/**
 * `pnpm run deploy`: migrate the live database, then build and upload the app.
 *
 * The live site's own settings stay out of the repository (see
 * scripts/deployConfig.ts). They come from the environment, or from a
 * git-ignored `.deploy.env` here:
 *
 *   D1_DATABASE_ID=<the id `wrangler d1 create family-wiki` printed>
 *   DEPLOY_HOSTNAME=wiki.example.com    (optional)
 *
 * With DEPLOY_HOSTNAME the site is served at that address only (a custom
 * domain; workers.dev and preview addresses off) and SERVER_URL is set to it.
 *
 * `pnpm run deploy --check` says what it would deploy with, and stops.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

import {
  configuredId,
  resolveConfig,
  restoreInterrupted,
  settingsFrom,
  withResolvedConfig,
} from './deployConfig'

const CONFIG = 'wrangler.jsonc'
const BACKUP = '.wrangler.jsonc.before-deploy'
const SETTINGS = '.deploy.env'
const checkOnly = process.argv.includes('--check')

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}

if (restoreInterrupted(CONFIG, BACKUP)) {
  console.log(`An earlier deploy was interrupted: put ${CONFIG} back as it was.`)
}

// Never over a value already in the environment.
if (existsSync(SETTINGS)) process.loadEnvFile(SETTINGS)
const settings = settingsFrom(process.env)

const source = readFileSync(CONFIG, 'utf8')
const resolved = resolveConfig(source, settings)
if ('error' in resolved) stop(resolved.error)

const from = settings.databaseId ? 'from D1_DATABASE_ID' : `from ${CONFIG}`
console.log(
  `${checkOnly ? 'Would deploy' : 'Deploying'} with D1 database ${configuredId(resolved.config)} (${from})` +
    (settings.hostname ? `, at https://${settings.hostname}.` : ', at the address the config gives.'),
)
if (checkOnly) {
  console.log('Only checking: nothing was migrated, built or uploaded.')
  process.exit(0)
}

let child: ReturnType<typeof spawn> | undefined
const run = (script: string) =>
  new Promise<void>((resolve, reject) => {
    child = spawn('pnpm', ['run', script], { stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`\`pnpm run ${script}\` ${signal ? `was stopped (${signal})` : `failed (exit ${code})`}.`)),
    )
  })

// Ctrl-C reaches the step that is running too; it ends, and the config goes back below.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => child?.kill(signal))
}

try {
  await withResolvedConfig(CONFIG, BACKUP, resolved.config, async () => {
    // The database first, every time: a new table is there before the code that needs it.
    await run('deploy:database')
    await run('deploy:app')
  })
} catch (error) {
  stop(error instanceof Error ? error.message : String(error))
}
