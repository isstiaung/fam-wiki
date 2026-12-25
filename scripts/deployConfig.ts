/**
 * The live site's own settings for a deploy, kept out of the repository.
 *
 * `wrangler.jsonc` names no real Cloudflare resource: its database id is a
 * placeholder. `pnpm run deploy` (scripts/deploy.ts) reads the real values
 * from the environment or a git-ignored `.deploy.env`, writes them into
 * `wrangler.jsonc` for as long as the deploy runs, and puts the file back.
 *
 * It has to be `wrangler.jsonc` itself, not a copy: the production build
 * reads the database while it collects page data, and finds its config only
 * under that name.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

export const PLACEHOLDER_ID = 'DATABASE_ID'

export type DeploySettings = {
  /** `D1_DATABASE_ID`: the live D1 database, as `wrangler d1 create` printed it. */
  databaseId?: string
  /** `DEPLOY_HOSTNAME`: the site's address, on a domain in the same Cloudflare account. */
  hostname?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HOSTNAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i
/** Top-level keys the hostname adds. The tracked config must not set them too. */
const HOSTNAME_KEYS = ['workers_dev', 'preview_urls', 'routes', 'vars']

const isComment = (line: string) => line.trimStart().startsWith('//')
const ID_LINE = /^(\s*"database_id":\s*")([^"]*)(".*)$/

export function settingsFrom(env: Record<string, string | undefined>): DeploySettings {
  return {
    databaseId: env.D1_DATABASE_ID?.trim() || undefined,
    hostname: env.DEPLOY_HOSTNAME?.trim().toLowerCase() || undefined,
  }
}

/** The database id `wrangler.jsonc` itself carries (commented-out examples aside). */
export function configuredId(source: string): string | undefined {
  for (const line of source.split('\n')) {
    const found = !isComment(line) && ID_LINE.exec(line)
    if (found) return found[2]
  }
  return undefined
}

/**
 * `wrangler.jsonc` with the live settings written in, or why it can't be done.
 * With no settings, a config that already names a real database is used as is.
 */
export function resolveConfig(
  source: string,
  { databaseId, hostname }: DeploySettings,
): { config: string } | { error: string } {
  const current = configuredId(source)
  if (current === undefined) {
    return { error: 'wrangler.jsonc has no "database_id" line. Has the config changed shape?' }
  }
  if (databaseId && !UUID.test(databaseId)) {
    return { error: `D1_DATABASE_ID is not a database id: "${databaseId}". \`wrangler d1 list\` shows it.` }
  }
  if (!databaseId && current === PLACEHOLDER_ID) {
    return {
      error:
        'No database to deploy to. wrangler.jsonc carries a placeholder id, and D1_DATABASE_ID is not set.\n\n' +
        'Create the database (`wrangler d1 create family-wiki`), then either\n' +
        '  - put `D1_DATABASE_ID=<id>` in a `.deploy.env` file here (git ignores it), or\n' +
        '  - run `D1_DATABASE_ID=<id> pnpm run deploy`, or\n' +
        '  - write the id into wrangler.jsonc, if this copy of the repository is private.',
    }
  }
  if (hostname && !HOSTNAME.test(hostname)) {
    return { error: `DEPLOY_HOSTNAME is not a hostname: "${hostname}". Give it without https://, like wiki.example.com.` }
  }

  let lines = source.split('\n')
  if (databaseId) {
    let done = false
    lines = lines.map((line) => {
      if (done || isComment(line) || !ID_LINE.test(line)) return line
      done = true
      return line.replace(ID_LINE, `$1${databaseId}$3`)
    })
  }
  if (hostname) {
    const clash = HOSTNAME_KEYS.find((key) =>
      lines.some((line) => !isComment(line) && new RegExp(`^ {2}"${key}"\\s*:`).test(line)),
    )
    if (clash) {
      return { error: `wrangler.jsonc already sets "${clash}", which DEPLOY_HOSTNAME sets too. Remove one of them.` }
    }
    const open = lines.findIndex((line) => line.trim() === '{')
    if (open === -1) return { error: 'wrangler.jsonc does not start with "{". Has the config changed shape?' }
    lines.splice(
      open + 1,
      0,
      '  // Written in for this deploy from DEPLOY_HOSTNAME (scripts/deploy.ts).',
      '  "workers_dev": false,',
      '  "preview_urls": false,',
      `  "routes": [{ "pattern": "${hostname}", "custom_domain": true }],`,
      `  "vars": { "SERVER_URL": "https://${hostname}" },`,
    )
  }
  return { config: lines.join('\n') }
}

/**
 * Puts back a config that an interrupted deploy left resolved.
 * Returns whether there was one.
 */
export function restoreInterrupted(configPath: string, backupPath: string): boolean {
  if (!existsSync(backupPath)) return false
  writeFileSync(configPath, readFileSync(backupPath))
  rmSync(backupPath)
  return true
}

/**
 * Runs `work` with `resolved` as the config file, and puts the original back
 * afterwards, also when `work` fails. The original waits in `backupPath`
 * meanwhile, for `restoreInterrupted` if the process is killed outright.
 */
export async function withResolvedConfig<T>(
  configPath: string,
  backupPath: string,
  resolved: string,
  work: () => Promise<T>,
): Promise<T> {
  const original = readFileSync(configPath, 'utf8')
  if (resolved === original) return work()
  writeFileSync(backupPath, original)
  writeFileSync(configPath, resolved)
  try {
    return await work()
  } finally {
    restoreInterrupted(configPath, backupPath)
  }
}
