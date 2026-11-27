import { createHash } from 'node:crypto'
import fs from 'node:fs'

import { BlobReader, Uint8ArrayWriter, ZipReader, type FileEntry } from '@zip.js/zip.js/index-native.js'

import { openBackup } from '../../src/lib/backup/archive'
import type { Doc } from '../../src/lib/backup/format'
import { t } from '../unit/translator'

type Row = Record<string, unknown>

/**
 * What a backup holds, with ids replaced by things that survive a restore
 * (slugs, bodies, filenames), so the backup of a site and the backup of
 * that site restored elsewhere can be compared with `toEqual`.
 */
export async function backupSummary(file: string) {
  const archive = await openBackup(await fs.openAsBlob(file), t)
  const { records, versions } = archive
  const byId = (docs: Doc[]) => new Map(docs.map((d) => [String(d.id), d]))
  const people = byId(records.people)
  const slug = (id: unknown) => (id == null ? null : (people.get(String(id))?.slug ?? `missing:${id}`))
  const media = byId(records.media)
  const filename = (id: unknown) => media.get(String(id))?.filename ?? null
  const comments = byId(records.comments)
  const users = byId(records.users)
  const email = (id: unknown) => (id == null ? null : (users.get(String(id))?.email ?? `missing:${id}`))
  const articles = byId(records.articles)
  /** The records an article's rich text points at, by who they are. */
  const richTextRefs = (body: unknown) => {
    const refs: unknown[][] = []
    const name = (to: unknown, id: unknown) => (to === 'people' ? slug(id) : to === 'media' ? filename(id) : `${to}:${id}`)
    const walk = (node: Row) => {
      if (node.type === 'upload' || node.type === 'relationship') refs.push([node.type, node.relationTo, name(node.relationTo, node.value)])
      const doc = (node.fields as { linkType?: string; doc?: Row } | null)?.doc
      if (node.type === 'link' && doc) refs.push(['link', doc.relationTo, name(doc.relationTo, doc.value)])
      for (const child of (node.children as Row[] | undefined) ?? []) walk(child)
    }
    const root = (body as { root?: Row } | null)?.root
    if (root) walk(root)
    return refs
  }
  const changed = (c: Row) => [c.collection, c.collection === 'articles' ? slug(articles.get(String(c.id))?.person) : slug(c.id), c.before, c.after]

  const files: Record<string, string> = {}
  const zip = new ZipReader(new BlobReader(await fs.openAsBlob(file)))
  for (const entry of await zip.getEntries()) {
    if (entry.directory || !entry.filename.startsWith('media/')) continue
    const bytes = await (entry as FileEntry).getData(new Uint8ArrayWriter())
    files[entry.filename.split('/').pop()!] = createHash('sha256').update(bytes).digest('hex')
  }
  await zip.close()

  const sorted = <T>(rows: T[]) => rows.map((r) => JSON.stringify(r)).sort()
  const summary = {
    people: sorted(
      records.people.map((p: Row) => ({
        slug: p.slug,
        name: p.displayName,
        status: p._status,
        birth: p.birth,
        nicknames: (p.nicknames as Row[] | undefined)?.map((n) => n.name),
        photo: filename(p.photo),
        changeSet: p.changeSet ?? null,
        createdAt: p.createdAt,
      })),
    ),
    parentLinks: sorted(records['parent-links'].map((l: Row) => [slug(l.parent), slug(l.child), l.kind, l._status])),
    partnerships: sorted(records.partnerships.map((p: Row) => [slug(p.personA), slug(p.personB), p.endReason, p.start])),
    articles: sorted(records.articles.map((a: Row) => [slug(a.person), a.searchText, a._status, richTextRefs(a.body)])),
    entries: sorted(
      records.entries.map((e: Row) => [
        e.type,
        e.body,
        e.place ?? null,
        e._status,
        (e.subjects as unknown[]).map(slug),
        (e.media as unknown[] | undefined)?.map(filename),
        e.createdAt,
      ]),
    ),
    comments: sorted(
      records.comments.map((c: Row) => [c.body, c.parent ? comments.get(String(c.parent))?.body : null, c.createdAt]),
    ),
    discussion: sorted(records['discussion-messages'].map((m: Row) => [m.body, slug(m.person), m.createdAt])),
    media: sorted(
      records.media.map((m: Row) => {
        // Without `url`, which depends on the server's address.
        const { url: _url, ...thumbnail } = ((m.sizes as { thumbnail?: Row } | undefined)?.thumbnail ?? {}) as Row
        return [m.filename, m.alt, m.mimeType, m.filesize, thumbnail]
      }),
    ),
    // Undo and the review match records by id: compare them by who they are.
    tell: sorted(
      records['tell-submissions'].map((s: Row) => {
        const applied = s.applied as { updated?: Row[] } | null
        const proposal = s.proposal as { people?: Row[] } | null
        return {
          title: s.title,
          status: s.status,
          changeSet: s.changeSet ?? null,
          source: filename(s.source),
          about: ((s.about as unknown[] | undefined) ?? []).map(slug),
          toldBy: slug(s.toldBy),
          createdBy: email(s.createdBy),
          applied: applied ? { ...applied, updated: applied.updated?.map(changed) } : null,
          matches: proposal?.people?.map((p) => slug(p.existingId)) ?? null,
          createdAt: s.createdAt,
        }
      }),
    ),
    // History, including drafts still waiting for review, per record.
    versions: sorted(
      versions.people.map((v) => [slug(v.parent), v.version._status, v.version.occupation ?? null, v.latest, v.createdAt]),
    ),
    kinship: archive.kinship?.overrides?.map(({ id: _id, ...o }) => o) ?? [],
    files,
  }
  await archive.close()
  return { summary, manifest: archive.manifest, records }
}
