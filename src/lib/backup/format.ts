// The backup archive (a zip):
//
//   manifest.json                 format, version, when, app commit, schema, counts, media list
//   data/<collection>.jsonl       every document, one JSON object per line, ids as stored
//   versions/<collection>.jsonl   every version of the moderated collections (history and pending drafts)
//   globals/kinship-terms.json    the family's kinship term overrides
//   media/<id>/<filename>         each media item's original file from R2
//   media/<id>/thumbnail/<name>   its thumbnail, when the photo uploader made one
//
// Ids are the source site's; a restore creates new records and maps old ids
// to new ones (see remap.ts). JSON Lines so a large collection can be written
// and read a page at a time.

export const BACKUP_FORMAT = 'family-wiki-backup'

/**
 * How often a running restore says it's still alive while a long step (a big
 * file) runs. Here rather than in ./restore, which the admin page's client
 * component must not import for its value: that module pulls in node:crypto
 * and Payload (tests/unit/clientImports.spec.ts).
 */
export const RESTORE_HEARTBEAT_MS = 60_000
export const BACKUP_VERSION = 1

/** Collections in restore order: everything a record points at comes before it. */
export const RESTORE_ORDER = [
  'users',
  'media',
  'people',
  'parent-links',
  'partnerships',
  'articles',
  'entries',
  'comments',
  'discussion-messages',
  'tell-submissions',
  // Remembered Google Sheet links, by sheet name. Import records themselves
  // (imports) aren't kept: an import from before a restore can't be undone
  // after it, but people keep their sheet name, key and imported values, so
  // re-importing the sheet still updates them.
  'import-sources',
] as const
export type BackupSlug = (typeof RESTORE_ORDER)[number]

/** Collections that are restored as records with versions (the moderated ones). */
export const VERSIONED = ['people', 'parent-links', 'partnerships', 'articles', 'entries'] as const
export type VersionedSlug = (typeof VERSIONED)[number]
export const isVersioned = (slug: string): slug is VersionedSlug => (VERSIONED as readonly string[]).includes(slug)

/** The content collections a restore needs empty (accounts may already exist). */
export const CONTENT = RESTORE_ORDER.filter((slug) => slug !== 'users')

/**
 * Account fields worth keeping. Never password hashes, salts, sessions, reset
 * tokens or Google ids: restored accounts can't sign in with a password and
 * match their Google sign-in by email.
 */
export const USER_FIELDS = ['id', 'email', 'name', 'role', 'status', 'person', 'requestedPerson', 'kinshipLanguage', 'createdAt'] as const

export interface Ref {
  field: string
  to: BackupSlug
  many?: boolean
  /** The record can't exist without it: skip the record if it can't be mapped. */
  required?: boolean | ((doc: Record<string, unknown>) => boolean)
}

/**
 * Every relationship field, by collection. Users' `person` links are set at
 * the end (people come after users), and comments may reply to comments.
 */
export const REFS: Record<BackupSlug, Ref[]> = {
  users: [
    { field: 'person', to: 'people' },
    { field: 'requestedPerson', to: 'people' },
  ],
  media: [{ field: 'uploadedBy', to: 'users' }],
  people: [
    { field: 'photo', to: 'media' },
    { field: 'submittedBy', to: 'users' },
  ],
  'parent-links': [
    { field: 'parent', to: 'people', required: true },
    { field: 'child', to: 'people', required: true },
    { field: 'submittedBy', to: 'users' },
  ],
  partnerships: [
    { field: 'personA', to: 'people', required: true },
    { field: 'personB', to: 'people', required: true },
    { field: 'submittedBy', to: 'users' },
  ],
  articles: [
    { field: 'person', to: 'people', required: true },
    { field: 'submittedBy', to: 'users' },
  ],
  entries: [
    // A photo may have nobody tagged yet; a post is always about someone.
    { field: 'subjects', to: 'people', many: true, required: (doc) => doc.type !== 'photo' },
    { field: 'sourcePerson', to: 'people' },
    // A photo is its file: without it there's nothing to show.
    { field: 'media', to: 'media', many: true, required: (doc) => doc.type === 'photo' },
    { field: 'submittedBy', to: 'users' },
  ],
  comments: [
    { field: 'entry', to: 'entries', required: true },
    { field: 'author', to: 'users', required: true },
    { field: 'parent', to: 'comments' },
  ],
  'discussion-messages': [
    { field: 'person', to: 'people', required: true },
    { field: 'author', to: 'users', required: true },
  ],
  // Ids inside `applied` and `proposal` are remapped separately (remapTellSubmission).
  'tell-submissions': [
    { field: 'source', to: 'media' },
    { field: 'about', to: 'people', many: true },
    { field: 'toldBy', to: 'people' },
    { field: 'createdBy', to: 'users' },
  ],
  'import-sources': [],
}

export type Doc = Record<string, unknown> & { id: number | string }

/** One version from Payload's versions table. */
export interface VersionDoc {
  id: number | string
  parent: number | string
  version: Record<string, unknown>
  createdAt: string
  updatedAt: string
  latest?: boolean | null
}

export interface MediaFile {
  id: number | string
  /** Path of the file inside the archive. */
  path: string
  filename: string
  mimeType: string
  size: number
  /** The photo's `thumbnail` size (a second R2 object), when it has one. Backups made before thumbnails lack it. */
  thumbnail?: { path: string; filename: string; size: number }
}

export interface Manifest {
  format: typeof BACKUP_FORMAT
  version: number
  createdAt: string
  /** The app's git commit, when known. */
  commit: string | null
  /** The newest database migration the source had run. */
  schema: string | null
  counts: Record<string, number>
  media: MediaFile[]
  /**
   * Files that should have been in the backup but weren't in storage when it
   * was made (a media item whose R2 object is gone, or its thumbnail). Older
   * backups lack it.
   */
  missing?: MissingFile[]
}

export interface MissingFile {
  id: number | string
  filename: string
  /** Only the thumbnail is missing; the original file is in the backup. */
  thumbnail?: boolean
}

/** Where a media item's file sits in R2: `[prefix/][_objectKey/]filename`, as @payloadcms/storage-r2 stores it. */
export const objectKeyOf = (doc: { prefix?: unknown; _objectKey?: unknown; filename?: unknown }) =>
  [doc.prefix, doc._objectKey, doc.filename].filter((part) => typeof part === 'string' && part).join('/')

/** Stop listing individual problems after this many; the restore still goes on. */
const MAX_WARNINGS = 50

/** Add a restore warning, keeping the list readable when a backup has many problems. */
export function addWarning(state: { warnings: string[] }, message: string) {
  if (state.warnings.length < MAX_WARNINGS) state.warnings.push(message)
  else if (state.warnings.length === MAX_WARNINGS) state.warnings.push('…')
}

/**
 * Accounts from the dev seed (`pnpm seed`): they have well-known passwords,
 * so a restore never creates them, wherever the backup came from.
 */
export const isDevAccount = (email: string) => email.toLowerCase().endsWith('@family.local')

export const mediaPath = (id: number | string, filename: string) => `media/${id}/${filename}`
export const thumbnailPath = (id: number | string, filename: string) => `media/${id}/thumbnail/${filename}`

/** A thumbnail is written from the browser at upload time; anything this big isn't one. */
export const MAX_THUMBNAIL_BYTES = 1024 * 1024

/** The thumbnail's name, if it's safe to use as the last part of an R2 key. */
export function thumbnailFilename(doc: Record<string, unknown>): string | undefined {
  const name = (doc.sizes as { thumbnail?: { filename?: unknown } } | null | undefined)?.thumbnail?.filename
  return typeof name === 'string' && name && !name.includes('/') && name !== '..' ? name : undefined
}
