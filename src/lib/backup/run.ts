import { chunks } from '@/lib/chunks'
import type { LibTranslator } from '@/lib/translator'
import { recordBatches, type BackupArchive, type RecordItem } from './archive'
import { addWarning, RESTORE_ORDER, type Doc, type MediaFile } from './format'
import type { RestoreState } from './restore'

/**
 * How a restore reaches the site: directly (scripts/restore.ts) or through
 * /backup/restore from the admin page. Every call is one small step.
 */
export interface RestoreTransport {
  /** Refuses (throws) unless the site can take the backup; returns the starting state. */
  start(): Promise<RestoreState>
  users(users: Doc[], state: RestoreState): Promise<{ state: RestoreState; created: { email: string; role: string }[] }>
  /** Upload one file and create its media item; returns the new state. */
  media(doc: Doc, file: MediaFile, archive: BackupArchive, state: RestoreState): Promise<RestoreState>
  records(slug: (typeof RESTORE_ORDER)[number], items: RecordItem[], state: RestoreState): Promise<RestoreState>
  finish(users: Doc[], kinship: BackupArchive['kinship'], state: RestoreState): Promise<RestoreState>
  undo(state: RestoreState): Promise<{ state: RestoreState; done: boolean }>
  /**
   * Everything is restored: mark the restore finished (RESTORE `complete`,
   * src/lib/backup/restore.ts), so nothing ever offers to clear it. Part of
   * the restore: if it fails, the restore is undone like any failed step.
   */
  complete(state: RestoreState): Promise<RestoreState>
  /** The restore finished, or its undo did: remove its note (RESTORE `end`). */
  end(state: RestoreState): Promise<void>
}

/**
 * A step that failed part-way. `state` includes whatever it had created
 * before failing (records of a batch before the one that failed), so the
 * undo removes those too.
 */
export class StepFailed extends Error {
  constructor(
    message: string,
    readonly state?: RestoreState,
  ) {
    super(message)
  }
}

const ACCOUNTS_PER_STEP = 20

export interface RestoreProgress {
  done: number
  total: number
  /** What's happening now, for the progress line. */
  stage: 'accounts' | 'files' | 'records' | 'finishing' | 'undoing'
  collection?: string
}

/** The restore failed and so did removing what it had added: the site has part of the backup. */
export class UndoFailed extends Error {
  constructor(
    readonly cause: unknown,
    readonly undoError: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause))
  }
}

export interface RestoreSummary {
  counts: Record<string, number>
  created: { email: string; role: string }[]
  warnings: string[]
}

/**
 * Restore a whole backup, step by step: accounts, media files, then records
 * in an order where everything a record points at already exists, then
 * account links and kinship terms. A file missing from the backup is a
 * warning (what needed it is skipped or loses that link); if a step fails,
 * everything this restore created is removed again before the error is
 * passed on.
 */
export async function runRestore(
  archive: BackupArchive,
  transport: RestoreTransport,
  t: LibTranslator,
  onProgress: (progress: RestoreProgress) => void = () => {},
): Promise<RestoreSummary> {
  const media = new Map(archive.manifest.media.map((m) => [String(m.id), m]))
  const plan = RESTORE_ORDER.filter((slug) => slug !== 'users' && slug !== 'media').map(
    (slug) => [slug, recordBatches(archive, slug)] as const,
  )
  // Accounts a few at a time too: each is a query or two.
  const accounts = chunks(archive.records.users, ACCOUNTS_PER_STEP)
  const total = 2 * accounts.length + 1 + archive.records.media.length + plan.reduce((sum, [, batches]) => sum + batches.length, 0)
  let done = 0
  const step = (stage: RestoreProgress['stage'], collection?: string) => onProgress({ done: done++, total, stage, collection })

  let state = await transport.start()
  const created: RestoreSummary['created'] = []
  try {
    for (const users of accounts) {
      step('accounts')
      const result = await transport.users(users, state)
      state = result.state
      created.push(...result.created)
    }

    for (const doc of archive.records.media) {
      step('files')
      const file = media.get(String(doc.id))
      if (file && archive.file(file.path)) state = await transport.media(doc, file, archive, state)
      else addWarning(state, t('backup.fileMissing', { file: String(doc.filename ?? doc.id) }))
    }

    for (const [slug, batches] of plan) {
      for (const batch of batches) {
        step('records', slug)
        state = await transport.records(slug, batch, state)
      }
    }

    for (const users of accounts) {
      step('finishing')
      state = await transport.finish(users, null, state)
    }
    step('finishing')
    state = await transport.finish([], archive.kinship, state)
    state = await transport.complete(state)
    onProgress({ done: total, total, stage: 'finishing' })
  } catch (error) {
    if (error instanceof StepFailed && error.state) state = error.state
    try {
      for (let finished = false; !finished; ) {
        onProgress({ done, total, stage: 'undoing' })
        ;({ state, done: finished } = await transport.undo(state))
      }
    } catch (undoError) {
      throw new UndoFailed(error, undoError)
    }
    // The site is empty again; a note left behind lists only what was removed, and the next restore replaces it.
    await transport.end(state).catch(() => {})
    throw error
  }
  try {
    await transport.end(state)
  } catch {
    // Everything is restored and the note says so; it's just still there.
    addWarning(state, t('backup.markerLeft'))
  }

  const counts = Object.fromEntries(Object.entries(state.ids).map(([slug, ids]) => [slug, Object.keys(ids ?? {}).length]))
  return { counts, created, warnings: state.warnings }
}
