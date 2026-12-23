import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * A file `pnpm family` (scripts/family.sh) leaves in its data folder. Whatever
 * later points LOCAL_STATE_PATH at that folder, it holds a real family's
 * wiki, not a test site.
 */
export const FAMILY_MARKER = '.family-wiki'

/** The path with symlinks followed, as far as it exists yet. */
function real(target: string): string {
  let existing = path.resolve(target)
  const rest: string[] = []
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing)
    if (parent === existing) break
    rest.unshift(path.basename(existing))
    existing = parent
  }
  return path.join(fs.realpathSync(existing), ...rest)
}

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent + path.sep)

/**
 * Why the made-up family must not be seeded into this local state folder
 * (LOCAL_STATE_PATH), or undefined if it may be. `pnpm family` sets
 * FAMILY_WIKI, which the seed refuses, but `LOCAL_STATE_PATH=~/FamilyWiki/data
 * pnpm seed` doesn't go through it, and a family wiki nobody has added to yet
 * has no people, so the seed's "already has people" check lets it through.
 * Refused: the family wiki's folder (~/FamilyWiki, or where FAMILY_WIKI_DATA
 * says) and anything in it, and any folder `pnpm family` has marked.
 */
export function seedRefusal(
  statePath: string | undefined,
  env: Record<string, string | undefined> = process.env,
  home = os.homedir(),
): string | undefined {
  if (!statePath) return undefined
  const state = real(statePath)
  const why = `Refusing to seed ${state}: it belongs to your family wiki (pnpm family). The sample family only goes in the test site.`
  const homes = [path.join(home, 'FamilyWiki'), env.FAMILY_WIKI_DATA].filter((p): p is string => Boolean(p)).map(real)
  if (homes.some((root) => inside(state, root))) return why
  // Marked by `pnpm family`, here or in a folder above (local D1 and R2 live in v3/… inside it).
  for (let dir = state; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, FAMILY_MARKER))) return why
    if (path.dirname(dir) === dir) return undefined
  }
}
