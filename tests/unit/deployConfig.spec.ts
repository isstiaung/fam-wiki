import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  PLACEHOLDER_ID,
  configuredId,
  resolveConfig,
  restoreInterrupted,
  settingsFrom,
  withResolvedConfig,
} from '../../scripts/deployConfig'

const tracked = readFileSync(path.resolve(__dirname, '../../wrangler.jsonc'), 'utf8')
const ID = '01234567-89ab-cdef-0123-456789abcdef'

/** JSON with comments and trailing commas, as wrangler reads it. */
function parseJsonc(text: string) {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      out += c
      if (c === '\\') out += text[++i]
      else if (c === '"') inString = false
    } else if (c === '"') {
      inString = true
      out += c
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else out += c
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

const config = (result: ReturnType<typeof resolveConfig>) => {
  if ('error' in result) throw new Error(result.error)
  return result.config
}
const error = (result: ReturnType<typeof resolveConfig>) => ('error' in result ? result.error : '')

describe('the tracked wrangler.jsonc', () => {
  it('names no real Cloudflare resource', () => {
    expect(configuredId(tracked)).toBe(PLACEHOLDER_ID)
    const parsed = parseJsonc(tracked)
    expect(parsed.routes).toBeUndefined()
    expect(parsed.vars).toBeUndefined()
    expect(parsed.account_id).toBeUndefined()
  })
})

describe('resolveConfig', () => {
  it('writes the database id into the live binding only', () => {
    const resolved = config(resolveConfig(tracked, { databaseId: ID }))
    expect(parseJsonc(resolved)).toEqual({
      ...parseJsonc(tracked),
      d1_databases: [{ ...parseJsonc(tracked).d1_databases[0], database_id: ID }],
    })
    // The commented-out staging example keeps its placeholder.
    expect(resolved.split(PLACEHOLDER_ID).length).toBe(tracked.split(PLACEHOLDER_ID).length - 1)
  })

  it('serves the site at the hostname only, and tells the app its address', () => {
    const parsed = parseJsonc(config(resolveConfig(tracked, { databaseId: ID, hostname: 'wiki.example.com' })))
    expect(parsed.routes).toEqual([{ pattern: 'wiki.example.com', custom_domain: true }])
    expect(parsed.workers_dev).toBe(false)
    expect(parsed.preview_urls).toBe(false)
    expect(parsed.vars).toEqual({ SERVER_URL: 'https://wiki.example.com' })
    expect(parsed.name).toBe('family-wiki')
  })

  it('refuses to deploy to the placeholder', () => {
    expect(error(resolveConfig(tracked, {}))).toMatch(/No database to deploy to/)
  })

  it('uses a config that already names a database as it is', () => {
    const own = tracked.replace(`"database_id": "${PLACEHOLDER_ID}"`, `"database_id": "${ID}"`)
    expect(config(resolveConfig(own, {}))).toBe(own)
  })

  it('refuses a database id or hostname that is not one', () => {
    expect(error(resolveConfig(tracked, { databaseId: 'family-wiki' }))).toMatch(/not a database id/)
    for (const hostname of ['https://wiki.example.com', 'wiki.example.com/x', 'localhost', 'wiki example.com', 'a".b.com']) {
      expect(error(resolveConfig(tracked, { databaseId: ID, hostname })), hostname).toMatch(/not a hostname/)
    }
  })

  it('refuses a hostname when the config already has routes or vars', () => {
    const own = tracked.replace('  "name": "family-wiki",', '  "name": "family-wiki",\n  "vars": { "A": "b" },')
    expect(error(resolveConfig(own, { databaseId: ID, hostname: 'wiki.example.com' }))).toMatch(/already sets "vars"/)
  })

  it('says so when the config has no database line', () => {
    expect(error(resolveConfig('{\n}\n', { databaseId: ID }))).toMatch(/no "database_id" line/)
  })
})

describe('settingsFrom', () => {
  it('reads and tidies the two variables', () => {
    expect(settingsFrom({ D1_DATABASE_ID: ` ${ID} `, DEPLOY_HOSTNAME: 'Wiki.Example.com' })).toEqual({
      databaseId: ID,
      hostname: 'wiki.example.com',
    })
    expect(settingsFrom({ D1_DATABASE_ID: '', DEPLOY_HOSTNAME: ' ' })).toEqual({})
  })
})

describe('withResolvedConfig', () => {
  let dir: string
  let file: string
  let backup: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'deploy-config-'))
    file = path.join(dir, 'wrangler.jsonc')
    backup = path.join(dir, 'backup')
    writeFileSync(file, 'original')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('gives the work the resolved config, then puts the original back', async () => {
    const seen = await withResolvedConfig(file, backup, 'resolved', async () => readFileSync(file, 'utf8'))
    expect(seen).toBe('resolved')
    expect(readFileSync(file, 'utf8')).toBe('original')
    expect(existsSync(backup)).toBe(false)
  })

  it('puts the original back when the work fails', async () => {
    await expect(
      withResolvedConfig(file, backup, 'resolved', async () => {
        throw new Error('build failed')
      }),
    ).rejects.toThrow('build failed')
    expect(readFileSync(file, 'utf8')).toBe('original')
    expect(existsSync(backup)).toBe(false)
  })

  it('leaves the file alone when there is nothing to write in', async () => {
    await withResolvedConfig(file, backup, 'original', async () => {
      expect(existsSync(backup)).toBe(false)
    })
    expect(readFileSync(file, 'utf8')).toBe('original')
  })

  it('recovers from a deploy that was killed half-way', () => {
    writeFileSync(backup, 'original')
    writeFileSync(file, 'resolved')
    expect(restoreInterrupted(file, backup)).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe('original')
    expect(existsSync(backup)).toBe(false)
    expect(restoreInterrupted(file, backup)).toBe(false)
  })
})
