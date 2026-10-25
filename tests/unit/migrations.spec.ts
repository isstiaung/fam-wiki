import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * D1 can't switch foreign keys off (PRAGMA foreign_keys=OFF is ignored, and
 * defer_foreign_keys doesn't stop ON DELETE actions). Drizzle's SQLite table
 * rebuild — create __new_x, copy, DROP TABLE x, rename — therefore fires
 * ON DELETE SET NULL on every table referencing x: rebuilding `people` would
 * silently null every parent link. Verified locally on 2026-10-25.
 *
 * A migration that rebuilds a table must back up and restore the referencing
 * columns by hand, then carry the marker below to pass this check.
 */
const REVIEWED = 'fk-safe: reviewed'
const dir = path.resolve(__dirname, '../../src/migrations')

describe('migrations', () => {
  const files = readdirSync(dir).filter((f) => /^\d{8}_\d{6}_.+\.ts$/.test(f))

  // Checks `down` too: rolling back is exactly when nobody is looking closely.
  it.each(files)('%s does not rebuild tables unless reviewed', (file) => {
    const source = readFileSync(path.join(dir, file), 'utf8')
    const rebuilds = [...source.matchAll(/CREATE TABLE \\?`(__new_[a-z_]+)/g)].map((m) => m[1])
    if (rebuilds.length && !source.includes(REVIEWED)) {
      throw new Error(
        `${file} rebuilds ${rebuilds.join(', ')}. On D1 this nulls foreign keys pointing at those tables. ` +
          `Back up and restore the referencing columns, then add "// ${REVIEWED}".`,
      )
    }
    expect(true).toBe(true)
  })
})
