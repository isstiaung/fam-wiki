/**
 * The words stored in moderated records' `changeSet` and `origin` fields, in
 * one place. Two fields, three jobs:
 *
 * - `changeSet` groups drafts that are reviewed together (a new person and
 *   their links, an upload batch, a Tell the wiki submission). Every edit
 *   saves its own (usually none), so it says nothing about where a record
 *   came from once it has been edited.
 * - `origin` says what created the record: a Tell the wiki submission
 *   (`tell-<uuid>`), a spreadsheet or GEDCOM import (`import-<uuid>`) or a
 *   photo upload batch (`photos-<userId>-<batch>`). Set once when the record
 *   is created (from its change set, see originField), never changed; undo
 *   finds what a submission or import created by it.
 * - Single versions (never a record) carry a marker in `changeSet`:
 *   RESTORED (the copy saved when an edit was rejected) and MERGED (saved by
 *   merging two people), so history and Recent changes can skip them.
 */

export const TELL_PREFIX = 'tell-'
export const IMPORT_PREFIX = 'import-'
export const PHOTOS_PREFIX = 'photos-'

/** Change sets that name where records came from, and so become their `origin`. */
const ORIGIN_PREFIXES = [TELL_PREFIX, IMPORT_PREFIX, PHOTOS_PREFIX]

/** The origin a record created under this change set has, or null for a plain review group. */
export const originOf = (changeSet: unknown): string | null =>
  typeof changeSet === 'string' && ORIGIN_PREFIXES.some((p) => changeSet.startsWith(p)) ? changeSet : null

/**
 * Marks the version saved when rejecting an edit to a live record (only that
 * version, never the record): it just puts the published content back, so
 * history and recent changes skip it.
 */
export const RESTORED = 'restored'

/**
 * Marks the versions saved by merging two people (src/lib/merge): moving a
 * memory or an article onto the person who stays isn't an edit to it, so
 * Recent changes shows the merge as one change instead.
 */
export const MERGED = 'merged'

/** A marker on a single version, never a record's own change set. */
export const isVersionMarker = (value: unknown) => value === RESTORED || value === MERGED

/**
 * The change set for one sitting of photo uploads: the browser picks the
 * batch id, the account is added so nobody can slip drafts into someone
 * else's batch (and the tagging page opens a member's own batches only).
 */
export function photoBatch(userId: number | string, batch: unknown): string | undefined {
  return typeof batch === 'string' && /^[a-zA-Z0-9-]{8,64}$/.test(batch) ? `${PHOTOS_PREFIX}${userId}-${batch}` : undefined
}

/** The uploader and batch id of a photo batch's change set, if it is one. */
export function parsePhotoBatch(changeSet: unknown): { userId: string; batch: string } | undefined {
  const match = typeof changeSet === 'string' ? /^photos-([^-]+)-(.+)$/.exec(changeSet) : null
  return match ? { userId: match[1], batch: match[2] } : undefined
}

/** Whether this photo batch was uploaded by this account. */
export const isOwnPhotoBatch = (changeSet: string, userId: number | string) => parsePhotoBatch(changeSet)?.userId === String(userId)
