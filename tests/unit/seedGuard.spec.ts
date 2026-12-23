import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

import { FAMILY_MARKER, seedRefusal } from '@/seed/guard'

// Only temporary folders: a made-up home, never the real ~/FamilyWiki.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'family-wiki-seed-guard-')))
const home = path.join(tmp, 'home')
fs.mkdirSync(home)
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

const refusal = (statePath: string | undefined, env: Record<string, string | undefined> = {}) => seedRefusal(statePath, env, home)

describe('where the sample family may be seeded', () => {
  it('allows the test site and any other scratch folder', () => {
    expect(refusal(undefined)).toBeUndefined()
    expect(refusal(path.join(tmp, 'wiki-check'))).toBeUndefined()
    // Next to the family folder isn't inside it.
    expect(refusal(path.join(home, 'FamilyWiki-scratch', 'data'))).toBeUndefined()
  })

  it('refuses the family wiki’s folder, however it is spelt', () => {
    const family = path.join(home, 'FamilyWiki')
    expect(refusal(path.join(family, 'data'))).toMatch(/your family wiki/)
    expect(refusal(family)).toMatch(/your family wiki/)
    expect(refusal(path.join(home, 'elsewhere', '..', 'FamilyWiki', 'data', 'v3'))).toMatch(/your family wiki/)
    // Through a symlink.
    fs.mkdirSync(path.join(family, 'data'), { recursive: true })
    fs.symlinkSync(path.join(family, 'data'), path.join(tmp, 'shortcut'))
    expect(refusal(path.join(tmp, 'shortcut'))).toMatch(/your family wiki/)
  })

  it('refuses wherever FAMILY_WIKI_DATA says the family wiki lives', () => {
    const moved = path.join(tmp, 'moved')
    expect(refusal(path.join(moved, 'data'), { FAMILY_WIKI_DATA: moved })).toMatch(/your family wiki/)
    expect(refusal(path.join(moved, 'data'))).toBeUndefined()
  })

  it('refuses any folder `pnpm family` has marked, even with FAMILY_WIKI_DATA no longer set', () => {
    const data = path.join(tmp, 'once-moved', 'data')
    fs.mkdirSync(data, { recursive: true })
    expect(refusal(data)).toBeUndefined()
    fs.writeFileSync(path.join(data, FAMILY_MARKER), '')
    expect(refusal(data)).toMatch(/your family wiki/)
    // A folder inside it too (local D1 and R2 live in v3/…).
    expect(refusal(path.join(data, 'v3'))).toMatch(/your family wiki/)
  })

  it('`pnpm family` marks its data folder before it runs anything', () => {
    const script = fileURLToPath(new URL('../../scripts/family.sh', import.meta.url))
    const dataRoot = path.join(tmp, 'by-script')
    // An unknown command: the script prepares its folder, prints the usage and stops, starting nothing.
    expect(() =>
      execFileSync('sh', [script, 'no-such-command'], { env: { PATH: process.env.PATH, HOME: home, FAMILY_WIKI_DATA: dataRoot } as unknown as NodeJS.ProcessEnv, stdio: 'pipe' }),
    ).toThrow(/Usage: pnpm family/)
    expect(fs.existsSync(path.join(dataRoot, 'data', FAMILY_MARKER))).toBe(true)
    expect(refusal(path.join(dataRoot, 'data'))).toMatch(/your family wiki/)
  })
})
