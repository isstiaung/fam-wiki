import { randomBytes, randomUUID } from 'node:crypto'

import { createLocalReq, ValidationError, type CollectionSlug, type Payload, type Where } from 'payload'

import { originOf } from '@/lib/changeSets'
import { chunks, MAX_IN } from '@/lib/chunks'
import { TRUSTED_IMPORT } from '@/lib/import/apply'
import { freeUploadName } from '@/lib/mediaNames'
import { isJpeg } from '@/lib/photos'
import { canTransition, defineMachine, isStale, nextState } from '@/lib/stateMachine'
import type { LibTranslator } from '@/lib/translator'
import { isThumbnailName, planParts } from '@/lib/uploadRules'
import type { RecordItem } from './archive'
import {
  addWarning as warn,
  CONTENT,
  isDevAccount,
  isVersioned,
  MAX_THUMBNAIL_BYTES,
  objectKeyOf,
  RESTORE_HEARTBEAT_MS,
  thumbnailFilename,
  type BackupSlug,
  type Doc,
  type VersionDoc,
} from './format'
import { mapped, remapRecord, remapTellSubmission, setMapped, versionsInOrder, type IdMap } from './remap'

// The server half of a restore. Each function is one step small enough for a
// single Worker request; scripts/restore.ts calls them directly and the admin
// page calls them through /backup/restore (see run.ts for the order). The
// state travels with every step, so no step needs to remember anything.

export interface RestoreState {
  /** The restore's note in R2 (RestoreMarker): steps of a restore that was cleared or replaced are refused. */
  restoreId: string
  ids: IdMap
  /** Accounts this restore created; accounts matched by email are left alone on undo. */
  createdUsers: number[]
  /** The restoring admin, credited where an author's account wasn't restored. */
  fallbackUser: number
  warnings: string[]
}

export const newRestoreState = (adminId: number, restoreId = ''): RestoreState => ({ restoreId, ids: {}, createdUsers: [], fallbackUser: adminId, warnings: [] })

/** Restored records skip checks that only make sense for new edits, and Claude/Whisper (no req.file). */
const context = { [TRUSTED_IMPORT]: true, restoring: true }
const write = { depth: 0, overrideAccess: true, context } as const

/**
 * Restored accounts keep the role and status they had. Without
 * `trustedSetup`, an account created without a signed-in admin is an access
 * request (a pending member; see Users' defaultStatus).
 */
export const accountContext = { ...context, trustedSetup: true }

/** Content already on the site, by collection; a restore needs all of it empty. Accounts don't count. */
export async function existingContent(payload: Payload): Promise<Record<string, number>> {
  const existing: Record<string, number> = {}
  for (const slug of CONTENT) {
    const { totalDocs } = await payload.count({ collection: slug, overrideAccess: true })
    if (totalDocs) existing[slug] = totalDocs
  }
  return existing
}

/** Why the site can't take this backup, or undefined if it can. */
export async function restoreProblem(payload: Payload, schema: string | null, t: LibTranslator): Promise<string | undefined> {
  const existing = await existingContent(payload)
  if (Object.keys(existing).length) {
    const list = Object.entries(existing)
      .map(([slug, n]) => `${n} ${slug}`)
      .join(', ')
    return t('backup.notEmpty', { list })
  }
  const latest = await payload.find({ collection: 'payload-migrations', sort: '-name', limit: 1, depth: 0, overrideAccess: true })
  const ours = (latest.docs[0]?.name as string | undefined) ?? ''
  // Migration names start with a timestamp, so they sort by age.
  if (schema && schema > ours) return t('backup.newerSchema')
  return undefined
}

/**
 * Accounts. Each backup account is matched by email to an account already on
 * the site. Unmatched ones are created only when asked (`createAccounts`),
 * active or pending as before, with a random password nobody knows: they
 * sign in with Google. Otherwise their posts are credited to the restoring
 * admin. Returns the accounts created, for the admin to check.
 */
export async function restoreUsers(
  payload: Payload,
  users: Doc[],
  state: RestoreState,
  { createAccounts }: { createAccounts: boolean },
  t: LibTranslator,
) {
  const created: { email: string; role: string }[] = []
  const emails = users.map((u) => String(u.email ?? '').toLowerCase()).filter(Boolean)
  const existing = new Map<string, number>()
  for (const slice of chunks(emails)) {
    const found = await payload.find({
      collection: 'users',
      where: { email: { in: slice } },
      pagination: false,
      depth: 0,
      overrideAccess: true,
      select: { email: true },
    })
    for (const u of found.docs) existing.set(u.email.toLowerCase(), u.id)
  }

  for (const user of users) {
    if (mapped(state.ids, 'users', user.id) !== undefined) continue
    const email = String(user.email ?? '').toLowerCase()
    const match = existing.get(email)
    if (match !== undefined) {
      setMapped(state.ids, 'users', user.id, match)
    } else if (createAccounts && email && isDevAccount(email)) {
      // The dev seed's accounts have well-known passwords: never carry them to another site.
      warn(state, t('backup.devAccountSkipped', { email }))
    } else if (createAccounts && email) {
      const doc = await payload.create({
        ...write,
        context: accountContext,
        collection: 'users',
        data: {
          email,
          name: (user.name as string | undefined) ?? undefined,
          role: user.role === 'admin' ? 'admin' : 'member',
          status: user.status === 'pending' ? 'pending' : 'active',
          kinshipLanguage: (user.kinshipLanguage as 'en') ?? undefined,
          password: randomBytes(32).toString('hex'),
          createdAt: user.createdAt as string | undefined,
        },
      })
      setMapped(state.ids, 'users', user.id, doc.id)
      state.createdUsers.push(doc.id)
      created.push({ email, role: doc.role })
    } else if (email) {
      warn(state, t('backup.accountSkipped', { email }))
    }
  }
  return { state, created }
}

const MEDIA_FIELDS = ['alt', 'uploadedBy', 'extractedText', 'description', 'transcript', 'transcriptClean', 'processedAt', 'width', 'height']

/** The media item's own fields from the backup: who uploaded it, alt text, Claude's and Whisper's text. */
function mediaData(doc: Doc, state: RestoreState) {
  const { data } = remapRecord('media', doc, state.ids, { fallbackUser: state.fallbackUser })
  return {
    ...Object.fromEntries(MEDIA_FIELDS.filter((f) => f in data).map((f) => [f, data[f]])),
    mimeType: doc.mimeType,
  }
}

type Bucket = Pick<R2Bucket, 'put' | 'createMultipartUpload'>

/**
 * Put a photo's thumbnail back next to its file, under the name it had, and
 * return the `sizes` that describe it (so avatars and galleries find it).
 * Undefined when the backup has no usable thumbnail for it. Thumbnails are
 * JPEGs the browser made (see storeThumbnail), named as it names them;
 * anything else in the archive is left out rather than served as an image.
 */
export async function restoreThumbnail(
  bucket: Pick<R2Bucket, 'put'>,
  item: { prefix?: unknown; _objectKey?: unknown },
  doc: Doc,
  bytes: Uint8Array | undefined,
) {
  const filename = thumbnailFilename(doc)
  if (!filename || !bytes?.length || bytes.length > MAX_THUMBNAIL_BYTES || !isJpeg(bytes)) return undefined
  // Media refuses a thumbnail under any other kind of name (src/lib/mediaNames.ts), and ours all have this shape.
  if (!isThumbnailName(filename)) return undefined
  const thumb = (doc.sizes as { thumbnail: Record<string, unknown> }).thumbnail
  const mimeType = 'image/jpeg'
  const dimension = (n: unknown) => (typeof n === 'number' && n > 0 ? n : null)
  // A Blob, not a Uint8Array: Miniflare's proxy mangles Buffers (cloudflare/workers-sdk#6047).
  await bucket.put(objectKeyOf({ ...item, filename }), new Blob([bytes as BlobPart]), { httpMetadata: { contentType: mimeType } })
  return {
    thumbnail: { filename, mimeType, filesize: bytes.length, width: dimension(thumb.width), height: dimension(thumb.height) },
  }
}

/**
 * Media whose files the browser has already uploaded (through /uploads, as
 * the admin): give each item back its metadata and thumbnail (sent along as
 * base64; a thumbnail is small) and remember its new id.
 */
export async function restoreMediaDetails(
  payload: Payload,
  bucket: Pick<R2Bucket, 'put'>,
  items: { doc: Doc; id: number; thumbnail?: string }[],
  state: RestoreState,
) {
  for (const { doc, id, thumbnail } of items) {
    let sizes
    if (thumbnail) {
      const item = await payload.findByID({ collection: 'media', id, depth: 0, overrideAccess: true })
      sizes = await restoreThumbnail(bucket, item, doc, new Uint8Array(Buffer.from(thumbnail, 'base64')))
    }
    await payload.update({ ...write, collection: 'media', id, data: { ...mediaData(doc, state), ...(sizes ? { sizes } : {}) } as never })
    setMapped(state.ids, 'media', doc.id, id)
  }
  return state
}

/**
 * Upload one media file straight to R2 and create its item (scripts/restore.ts).
 * The object goes where a direct upload would (`<objectKey>/<filename>`), so
 * Payload serves and deletes it as usual, thumbnail included. Big files go
 * up in parts.
 */
export async function restoreMediaFile(
  payload: Payload,
  bucket: Bucket,
  doc: Doc,
  file: { size: number; read: (onChunk: (chunk: Uint8Array) => Promise<void>) => Promise<void> },
  state: RestoreState,
  thumbnail?: Uint8Array,
) {
  if (mapped(state.ids, 'media', doc.id) !== undefined) return state
  // The name it had, unless that breaks Media's rules for names (an older item shaped like a thumbnail).
  const filename = await freeUploadName(payload, String(doc.filename))
  const objectKey = randomUUID()
  const key = objectKeyOf({ _objectKey: objectKey, filename })
  const mimeType = String(doc.mimeType ?? 'application/octet-stream')
  const { partSize, parts } = planParts(file.size)

  if (parts === 1) {
    const buffers: Uint8Array[] = []
    await file.read(async (chunk) => {
      buffers.push(chunk)
    })
    // A Blob, not a Uint8Array: Miniflare's proxy mangles Buffers (cloudflare/workers-sdk#6047).
    await bucket.put(key, new Blob(buffers as BlobPart[]), { httpMetadata: { contentType: mimeType } })
  } else {
    const upload = await bucket.createMultipartUpload(key, { httpMetadata: { contentType: mimeType } })
    try {
      const done: R2UploadedPart[] = []
      let pending: Uint8Array[] = []
      let pendingBytes = 0
      const flush = async () => {
        const blob = new Blob(pending as BlobPart[])
        pending = []
        pendingBytes = 0
        done.push(await upload.uploadPart(done.length + 1, blob))
      }
      await file.read(async (chunk) => {
        let offset = 0
        while (offset < chunk.length) {
          const take = Math.min(partSize - pendingBytes, chunk.length - offset)
          pending.push(chunk.subarray(offset, offset + take))
          pendingBytes += take
          offset += take
          if (pendingBytes === partSize) await flush()
        }
      })
      if (pendingBytes) await flush()
      await upload.complete(done)
    } catch (error) {
      await upload.abort().catch(() => {})
      throw error
    }
  }

  const sizes = await restoreThumbnail(bucket, { _objectKey: objectKey }, doc, thumbnail)
  const created = await payload.create({
    ...write,
    collection: 'media',
    data: { ...mediaData(doc, state), filename, filesize: file.size, _objectKey: objectKey, ...(sizes ? { sizes } : {}) } as never,
    context: { ...context, directUpload: true },
  })
  setMapped(state.ids, 'media', doc.id, created.id)
  return state
}

/**
 * Records of one collection, with their history. Each record is created
 * through Payload (hooks, slugs and validation as usual), published or as a
 * draft like the original, keeping its creation date. Then its versions are
 * replaced by the original ones, with their dates and authors, so the
 * History tab, Recent changes and any draft still waiting for review come
 * back as they were (a long history arrives over several steps, as
 * `continued` items). Already-restored records are skipped, so a step can be
 * retried. A record that fails validation (a post whose only file couldn't
 * be restored, say) is skipped with a warning rather than failing the
 * whole restore.
 */
export async function restoreRecords(payload: Payload, slug: BackupSlug, items: RecordItem[], state: RestoreState, t: LibTranslator) {
  for (const { doc, versions, continued } of items) {
    if (continued) {
      const id = mapped(state.ids, slug, doc.id)
      if (id !== undefined && versions?.length) await addVersions(payload, slug, id, versions, state)
      continue
    }
    if (mapped(state.ids, slug, doc.id) !== undefined) continue
    const { data, dropped, unusable } = remapRecord(slug, doc, state.ids, { fallbackUser: state.fallbackUser })
    if (unusable) {
      warn(state, t('backup.recordSkipped', { collection: slug, id: String(doc.id), field: unusable }))
      continue
    }
    if (slug === 'tell-submissions') dropped.push(...remapTellSubmission(data, state.ids))
    for (const d of dropped) {
      if (!['submittedBy', 'author', 'uploadedBy', 'createdBy'].includes(d.field)) {
        warn(state, t('backup.linkDropped', { collection: slug, id: String(doc.id), field: d.field }))
      }
    }
    const status = doc._status === 'draft' ? 'draft' : doc._status === 'published' ? 'published' : undefined
    // Backups from before `origin` existed: what created the record is its first version's change set.
    if (isVersioned(slug) && data.origin == null && versions?.length) {
      data.origin = originOf(versionsInOrder(versions)[0]?.version.changeSet) ?? undefined
    }
    let created
    try {
      created = await payload.create({
        ...write,
        collection: slug as CollectionSlug,
        data: { ...data, createdAt: doc.createdAt, ...(status ? { _status: status } : {}) } as never,
        draft: status === 'draft',
      })
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error
      warn(state, t('backup.recordInvalid', { collection: slug, id: String(doc.id), error: error.message }))
      continue
    }
    setMapped(state.ids, slug, doc.id, created.id as number)
    if (isVersioned(slug) && versions?.length) {
      const req = await createLocalReq({ context }, payload)
      await payload.db.deleteVersions({ collection: slug as CollectionSlug, where: { parent: { equals: created.id } }, req })
      await addVersions(payload, slug, created.id as number, versions, state)
    }
  }
  return state
}

/** Put a record's original versions back, oldest first, so the newest ends up marked as the latest. */
async function addVersions(payload: Payload, slug: BackupSlug, id: number, versions: VersionDoc[], state: RestoreState) {
  const req = await createLocalReq({ context }, payload)
  for (const v of versionsInOrder(versions)) {
    // Old versions may point at people since deleted: those links become empty.
    const { data } = remapRecord(slug, v.version, state.ids)
    await payload.db.createVersion({
      collectionSlug: slug as CollectionSlug,
      parent: id,
      versionData: {
        ...data,
        _status: v.version._status,
        createdAt: v.version.createdAt,
        updatedAt: v.version.updatedAt,
      } as never,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
      autosave: false,
      req,
    })
  }
}

/**
 * The last step: link accounts to the people they are ("this is me"), and
 * bring back the family's kinship terms. An account already on the site
 * keeps any link it has.
 */
export async function finishRestore(
  payload: Payload,
  users: Doc[],
  kinship: { overrides?: Record<string, unknown>[] | null } | null,
  state: RestoreState,
) {
  for (const user of users) {
    const id = mapped(state.ids, 'users', user.id)
    if (id === undefined) continue
    const person = mapped(state.ids, 'people', user.person)
    const requestedPerson = mapped(state.ids, 'people', user.requestedPerson)
    if (person === undefined && requestedPerson === undefined) continue
    const current = await payload.findByID({ collection: 'users', id, depth: 0, overrideAccess: true })
    const data: Record<string, number> = {}
    if (person !== undefined && !current.person) data.person = person
    if (requestedPerson !== undefined && !current.requestedPerson) data.requestedPerson = requestedPerson
    if (Object.keys(data).length) await payload.update({ ...write, collection: 'users', id, data })
  }

  const overrides = (kinship?.overrides ?? []).map(({ id: _id, ...o }) => o)
  if (overrides.length) {
    await payload.updateGlobal({ slug: 'kinship-terms', data: { overrides } as never, overrideAccess: true, context })
  }
  return state
}

/** Undo deletes in this order: what points at something goes before it. */
const UNDO_ORDER: BackupSlug[] = ['import-sources', 'tell-submissions', 'comments', 'discussion-messages', 'entries', 'articles', 'partnerships', 'parent-links', 'people', 'media']

/**
 * Remove what a failed restore created, `budget` records per call (call
 * again until `done`). Accounts that were already on the site stay.
 */
export async function undoRestore(payload: Payload, state: RestoreState, t: LibTranslator, budget = 25) {
  let left = budget
  for (const slug of UNDO_ORDER) {
    const map = state.ids[slug] ?? {}
    const olds = Object.keys(map)
    if (!olds.length) continue
    if (slug === 'people') await unlinkAccounts(payload, Object.values(map))
    for (const slice of chunks(olds.slice(0, left))) {
      const result = await payload.delete({
        collection: slug as CollectionSlug,
        where: { id: { in: slice.map((old) => map[old]) } },
        overrideAccess: true,
        context,
      })
      if (result.errors.length) throw new Error(t('backup.undoFailed', { errors: result.errors.map((e) => e.message).join('; ') }))
      for (const old of slice) delete map[old]
      left -= slice.length
    }
    if (left <= 0) return { state, done: false }
  }
  for (const slice of chunks(state.createdUsers.splice(0, left))) {
    await payload.delete({ collection: 'users', where: { id: { in: slice } }, overrideAccess: true, context })
  }
  delete state.ids.users
  return { state, done: state.createdUsers.length === 0 }
}

// ---------- The restore's note in R2 (the RESTORE machine) ----------

/**
 * A restore's life, as its note in R2 records it:
 *
 *   none ──start──▶ running ──complete──▶ finished ──end──▶ none
 *                     │  ▲ step (every step, and a heartbeat each minute)
 *                     │  │
 *                     │  └─ quiet for RESTORE_QUIET_MS: "stopped" (tab closed, script killed)
 *                     └──end (after its own undo)──▶ none      stopped ──clear──▶ none
 *
 * `stopped` is never written: it's a running note whose heartbeat has gone
 * quiet. Only a stopped restore can be cleared, and clearing removes only
 * what it created, so neither a finished restore whose note was left behind
 * nor one still running in another tab can be wiped from the Backup page.
 */
export const RESTORE = defineMachine({
  name: 'restore',
  states: ['none', 'running', 'stopped', 'finished'],
  events: {
    // From `stopped` too: one that stopped before creating anything (the site is still empty).
    start: { from: ['none', 'stopped', 'finished'], to: 'running', by: ['admin'] },
    step: { from: ['running'], to: 'running', by: ['system'] },
    complete: { from: ['running'], to: 'finished', by: ['system'] },
    end: { from: ['running', 'finished'], to: 'none', by: ['system'] },
    clear: { from: ['stopped'], to: 'none', by: ['admin'] },
  },
})
export type RestoreStatus = (typeof RESTORE.states)[number]

/** A running restore that hasn't taken a step or sent a heartbeat for this long has stopped. */
export const RESTORE_QUIET_MS = 5 * 60_000
// The browser needs the heartbeat interval too, so it lives in ./format (no server imports).
export { RESTORE_HEARTBEAT_MS }

/**
 * Where a restore keeps its note (in the media bucket, outside any file's
 * folder: media keys are `<uuid>/<name>` or a bare file name).
 */
const MARKER = '_restore/in-progress.json'

export interface RestoreMarker {
  /** This restore's id; every step carries it in its state (`restoreId`). */
  id: string
  phase: 'running' | 'finished'
  startedAt: string
  by: number
  /** Its last step or heartbeat. */
  heartbeatAt: string
  /** New ids of what it created, by collection, as of its last step. */
  created: Partial<Record<BackupSlug, number[]>>
}

/** Where a restore stands, from its note (or the lack of one). */
export function restoreStatus(marker: RestoreMarker | null, now = Date.now()): RestoreStatus {
  if (!marker) return 'none'
  if (marker.phase === 'finished') return 'finished'
  // Notes from before heartbeats have none: they can only be from a restore that stopped.
  return isStale(marker.heartbeatAt, RESTORE_QUIET_MS, now) ? 'stopped' : 'running'
}

export async function restoreMarker(bucket: Pick<R2Bucket, 'get'>): Promise<RestoreMarker | null> {
  const object = await bucket.get(MARKER)
  return object ? ((await object.json()) as RestoreMarker) : null
}

type MarkerBucket = Pick<R2Bucket, 'get' | 'put' | 'delete'>

/** The note and its etag, for a conditional write. */
async function readMarker(bucket: Pick<R2Bucket, 'get'>) {
  const object = await bucket.get(MARKER)
  return object ? { marker: (await object.json()) as RestoreMarker, etag: object.etag } : null
}

/** Write the note only if it's still the one read (or still absent): R2's compare-and-set. */
const writeMarker = (bucket: Pick<R2Bucket, 'put'>, marker: RestoreMarker, etag: string | undefined) =>
  bucket.put(MARKER, JSON.stringify(marker), {
    httpMetadata: { contentType: 'application/json' },
    onlyIf: etag ? { etagMatches: etag } : new Headers({ 'If-None-Match': '*' }),
  })

/**
 * Note that a restore is starting (RESTORE `start`); returns its id. Refuses
 * while another restore is running, here, in another tab or on the command
 * line. Check the site is empty first (restoreProblem).
 */
export async function beginRestore(bucket: MarkerBucket, by: number, t: LibTranslator): Promise<string> {
  const current = await readMarker(bucket)
  const status = restoreStatus(current?.marker ?? null)
  if (!canTransition(RESTORE, 'start', status)) throw new Error(runningMessage(current!.marker, t))
  const now = new Date().toISOString()
  const marker: RestoreMarker = { id: randomUUID(), phase: 'running', startedAt: now, by, heartbeatAt: now, created: {} }
  // Two starts at the same moment: only one write succeeds.
  if (!(await writeMarker(bucket, marker, current?.etag))) throw new Error(t('backup.alreadyRunning', { minutes: 0 }))
  return marker.id
}

const runningMessage = (marker: RestoreMarker, t: LibTranslator) => t('backup.alreadyRunning', { minutes: minutesSince(marker.startedAt) })

/** Whole minutes since an ISO time, for messages. */
export const minutesSince = (iso: string, now = Date.now()) => Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000))

/** The new ids in a restore's state, by collection (accounts aside: clearing keeps them). */
const createdIds = (state: Pick<RestoreState, 'ids'>) =>
  Object.fromEntries(
    Object.entries(state.ids)
      .filter(([slug]) => slug !== 'users')
      .map(([slug, ids]) => [slug, Object.values(ids ?? {})]),
  ) as RestoreMarker['created']

/**
 * Change this restore's note, retrying if a heartbeat wrote at the same
 * moment. Refuses if the note is gone or belongs to another restore: this
 * one was cleared as stopped, or replaced, so it mustn't go on.
 */
async function updateMarker(bucket: MarkerBucket, restoreId: string | undefined, t: LibTranslator, change: (m: RestoreMarker) => RestoreMarker) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await readMarker(bucket)
    if (!current || current.marker.id !== restoreId || current.marker.phase !== 'running') throw new RestoreReplaced(t('backup.restoreReplaced'))
    if (await writeMarker(bucket, change(current.marker), current.etag)) return
  }
  throw new RestoreReplaced(t('backup.restoreReplaced'))
}

/** A step came from a restore whose note is gone, finished or another restore's: it must not write. */
export class RestoreReplaced extends Error {}

/**
 * Before a step writes anything: the note must still be this restore's, and
 * running. Checking only afterwards (recordRestoreStep) refused the step
 * once it had already written: a tab left open on a restore that was
 * cleared or replaced would add accounts and records nobody's note lists,
 * and its undo would delete by id whatever holds those ids now.
 */
export async function requireRunningRestore(bucket: Pick<R2Bucket, 'get'>, restoreId: string | undefined, t: LibTranslator) {
  const current = await readMarker(bucket)
  if (!restoreId || !current || current.marker.id !== restoreId || current.marker.phase !== 'running') {
    throw new RestoreReplaced(t('backup.restoreReplaced'))
  }
}

/**
 * After every step (RESTORE `step`): what this restore has created so far,
 * and that it's still alive. With no state, just the heartbeat (sent while
 * a long step such as a big file runs).
 */
export async function recordRestoreStep(bucket: MarkerBucket, state: Pick<RestoreState, 'restoreId'> & Partial<Pick<RestoreState, 'ids'>>, t: LibTranslator) {
  await updateMarker(bucket, state.restoreId, t, (m) => ({
    ...m,
    heartbeatAt: new Date().toISOString(),
    ...(state.ids ? { created: createdIds(state as RestoreState) } : {}),
  }))
}

/** The last step (RESTORE `complete`): everything is restored, so nothing will ever offer to clear it. */
export async function completeRestore(bucket: MarkerBucket, state: RestoreState, t: LibTranslator) {
  await updateMarker(bucket, state.restoreId, t, (m) => ({ ...m, phase: 'finished', heartbeatAt: new Date().toISOString(), created: createdIds(state) }))
  return state
}

/**
 * Remove the note (RESTORE `end`): the restore finished, or its undo did.
 * Only this restore's own note; a later restore's is left alone.
 */
export async function endRestore(bucket: Pick<R2Bucket, 'get' | 'delete'>, restoreId: string | undefined) {
  const marker = await restoreMarker(bucket)
  if (marker && marker.id === restoreId) await bucket.delete(MARKER)
}

/**
 * Remove what a restore that stopped part-way created (RESTORE `clear`),
 * `budget` records per call (call again until `done`). Refuses unless the
 * restore has stopped: not while it's still running somewhere, and never
 * once it finished. It removes the records its note lists, plus records
 * dated before it started: a restore keeps the backup's creation dates and
 * the site was empty when it started, so those can only be from it (they
 * cover a step killed before the note caught up). Anything added on the
 * site since stays. Accounts stay too (a new restore matches them by email);
 * their "this is me" links to removed people are cleared.
 */
export async function clearPartialRestore(payload: Payload, bucket: MarkerBucket, t: LibTranslator, budget = 25) {
  const current = await readMarker(bucket)
  const status = restoreStatus(current?.marker ?? null)
  if (status === 'none') throw new Error(t('backup.nothingToClear'))
  if (status === 'running') throw new Error(t('backup.stillRunning', { minutes: minutesSince(current!.marker.heartbeatAt) }))
  const marker = current!.marker
  if (status === 'finished') {
    // Everything was restored and is the site's content now; only the note was left.
    await bucket.delete(MARKER)
    throw new Error(t('backup.restoreFinished'))
  }
  nextState(RESTORE, 'clear', status, 'admin')

  let left = budget
  for (const slug of UNDO_ORDER) {
    const recorded = marker.created?.[slug] ?? []
    // Media are new items made by uploading, dated now: only the note knows them.
    const filters: Where[] = [
      ...(slug === 'media' || !marker.startedAt ? [] : [{ createdAt: { less_than: marker.startedAt } }]),
      ...chunks(recorded).map((ids) => ({ id: { in: ids } })),
    ]
    for (const where of filters) {
      while (left > 0) {
        const found = await payload.find({ collection: slug as CollectionSlug, where, limit: Math.min(left, MAX_IN), depth: 0, overrideAccess: true })
        const ids = found.docs.map((d) => d.id as number)
        if (!ids.length) break
        if (slug === 'people') await unlinkAccounts(payload, ids)
        const result = await payload.delete({ collection: slug as CollectionSlug, where: { id: { in: ids } }, overrideAccess: true, context })
        if (result.errors.length) throw new Error(t('backup.undoFailed', { errors: result.errors.map((e) => e.message).join('; ') }))
        left -= ids.length
      }
    }
    if (left <= 0) return { done: false }
  }
  await bucket.delete(MARKER)
  return { done: true }
}

/** Accounts that say they are a restored person would block deleting them. */
async function unlinkAccounts(payload: Payload, people: number[]) {
  // Two relationship `in` lists in one query: half the usual chunk.
  for (const slice of chunks(people, MAX_IN / 2)) {
    const users = await payload.find({
      collection: 'users',
      where: { or: [{ person: { in: slice } }, { requestedPerson: { in: slice } }] },
      pagination: false,
      depth: 0,
      overrideAccess: true,
    })
    for (const u of users.docs) {
      const data: Record<string, null> = {}
      if (slice.includes(Number(u.person))) data.person = null
      if (slice.includes(Number(u.requestedPerson))) data.requestedPerson = null
      await payload.update({ ...write, collection: 'users', id: u.id, data })
    }
  }
}
