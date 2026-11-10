import { BlobReader, configure, TextWriter, ZipReader, type Entry, type FileEntry } from '@zip.js/zip.js/index-native.js'

import type { LibTranslator } from '@/lib/translator'
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  RESTORE_ORDER,
  VERSIONED,
  type BackupSlug,
  type Doc,
  type Manifest,
  type VersionDoc,
  type VersionedSlug,
} from './format'
import { repliesAfterParents } from './remap'

configure({ useWebWorkers: false })

/** A backup opened for restoring: the records in memory, media files read on demand. */
export interface BackupArchive {
  manifest: Manifest
  records: Record<BackupSlug, Doc[]>
  versions: Record<VersionedSlug, VersionDoc[]>
  kinship: { overrides?: Record<string, unknown>[] | null } | null
  /** The zip entry holding a file, by its path in the archive. */
  file(path: string): FileEntry | undefined
  close(): Promise<void>
}

const isFile = (entry: Entry): entry is FileEntry => !entry.directory

/**
 * Open a backup zip. Reads the central directory and the JSON; media stays in
 * the zip until it's uploaded. Works on a browser File, or in Node on
 * `fs.openAsBlob()`, which reads from disk as needed.
 */
export async function openBackup(blob: Blob, t: LibTranslator): Promise<BackupArchive> {
  const reader = new ZipReader(new BlobReader(blob))
  let entries: Entry[]
  try {
    entries = await reader.getEntries()
  } catch {
    throw new Error(t('backup.notABackup'))
  }
  const byPath = new Map(entries.filter(isFile).map((e) => [e.filename, e]))
  const text = async (path: string) => {
    const entry = byPath.get(path)
    return entry ? entry.getData(new TextWriter()) : undefined
  }
  const lines = async <T>(path: string): Promise<T[]> =>
    ((await text(path)) ?? '')
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as T)

  const manifestText = await text('manifest.json')
  const manifest = manifestText ? (JSON.parse(manifestText) as Manifest) : undefined
  if (manifest?.format !== BACKUP_FORMAT) throw new Error(t('backup.notABackup'))
  if (manifest.version > BACKUP_VERSION) throw new Error(t('backup.tooNew'))

  const records = {} as BackupArchive['records']
  for (const slug of RESTORE_ORDER) records[slug] = await lines<Doc>(`data/${slug}.jsonl`)
  records.comments = repliesAfterParents(records.comments)
  const versions = {} as BackupArchive['versions']
  for (const slug of VERSIONED) versions[slug] = await lines<VersionDoc>(`versions/${slug}.jsonl`)
  const kinshipText = await text('globals/kinship-terms.json')

  return {
    manifest,
    records,
    versions,
    kinship: kinshipText ? JSON.parse(kinshipText) : null,
    file: (path) => byPath.get(path),
    close: async () => {
      await reader.close()
    },
  }
}

export interface RecordItem {
  doc: Doc
  versions?: VersionDoc[]
}

/**
 * Records with their versions, in requests small enough for a Worker (which
 * may make 1,000 D1 queries a request): creating a record costs ten or so
 * queries, each version a few more.
 */
export function recordBatches(archive: BackupArchive, slug: BackupSlug, { maxRecords = 10, maxWeight = 40 } = {}): RecordItem[][] {
  const versions = new Map<string, VersionDoc[]>()
  if ((VERSIONED as readonly string[]).includes(slug)) {
    for (const v of archive.versions[slug as VersionedSlug]) {
      const key = String(v.parent)
      versions.set(key, [...(versions.get(key) ?? []), v])
    }
  }
  const batches: RecordItem[][] = []
  let batch: RecordItem[] = []
  let weight = 0
  for (const doc of archive.records[slug]) {
    const item: RecordItem = { doc, versions: versions.get(String(doc.id)) }
    const w = 1 + (item.versions?.length ?? 0)
    if (batch.length && (batch.length >= maxRecords || weight + w > maxWeight)) {
      batches.push(batch)
      batch = []
      weight = 0
    }
    batch.push(item)
    weight += w
  }
  if (batch.length) batches.push(batch)
  return batches
}
