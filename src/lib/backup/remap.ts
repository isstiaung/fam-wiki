import { parsePhotoBatch, photoBatch } from '@/lib/changeSets'

import { REFS, RESTORE_ORDER, type BackupSlug } from './format'

/** Old id → new id, per collection, for everything restored so far. */
export type IdMap = Partial<Record<BackupSlug, Record<string, number>>>

type Value = unknown

const idOf = (value: Value): string | undefined => {
  if (value == null) return undefined
  if (typeof value === 'object') return idOf((value as { id?: unknown }).id)
  return String(value)
}

export const mapped = (ids: IdMap, slug: BackupSlug, old: Value): number | undefined => {
  const key = idOf(old)
  return key === undefined ? undefined : ids[slug]?.[key]
}

export const setMapped = (ids: IdMap, slug: BackupSlug, old: Value, id: number) => {
  ;(ids[slug] ??= {})[String(idOf(old))] = id
}

/** Fields Payload manages, or that point at the old site, never copied into a new record. */
const MANAGED = new Set(['id', 'createdAt', 'updatedAt', '_status', 'url', 'thumbnailURL', 'sizes', '_objectKey', 'prefix'])

export interface Remapped {
  data: Record<string, unknown>
  /** References that pointed at something not in the backup (or not restored); they were dropped. */
  dropped: { field: string; id: string }[]
  /** A reference the record can't exist without was dropped; don't create it. */
  unusable?: string
}

export interface RemapOptions {
  /** Fields to leave out entirely, e.g. users' `person`, set once people exist. */
  omit?: string[]
  /** Account to credit when the original author's account wasn't restored. */
  fallbackUser?: number
}

/**
 * A record's data for the new site: relationship fields pointed at the new
 * ids, Payload-managed fields removed. Works on documents and on the
 * `version` inside a version alike.
 */
export function remapRecord(slug: BackupSlug, source: Record<string, unknown>, ids: IdMap, options: RemapOptions = {}): Remapped {
  const data: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(source)) {
    if (!MANAGED.has(key) && !options.omit?.includes(key)) data[key] = value
  }
  const result: Remapped = { data, dropped: [] }

  for (const ref of REFS[slug]) {
    if (options.omit?.includes(ref.field) || !(ref.field in source)) continue
    const value = source[ref.field]
    const required = typeof ref.required === 'function' ? ref.required(source) : ref.required
    const drop = (old: Value) => result.dropped.push({ field: ref.field, id: String(idOf(old)) })

    if (ref.many) {
      const olds = Array.isArray(value) ? value : []
      const news: number[] = []
      for (const old of olds) {
        const id = mapped(ids, ref.to, old)
        if (id === undefined) drop(old)
        else if (!news.includes(id)) news.push(id)
      }
      data[ref.field] = news
      if (required && !news.length) result.unusable ??= ref.field
      continue
    }

    if (value == null) {
      if (required) result.unusable ??= ref.field
      data[ref.field] = null
      continue
    }
    let id = mapped(ids, ref.to, value)
    if (id === undefined) {
      drop(value)
      if (ref.to === 'users' && options.fallbackUser !== undefined) id = options.fallbackUser
      else if (required) result.unusable ??= ref.field
    }
    data[ref.field] = id ?? null
  }

  // Ids inside an article's rich text: images, embedded records and internal links.
  if (slug === 'articles' && isEditorState(source.body)) {
    const drop = (old: Value) => result.dropped.push({ field: 'body', id: String(idOf(old)) })
    data.body = { ...source.body, root: { ...source.body.root, children: remapNodes(source.body.root.children ?? [], ids, drop) } }
  }

  // A photo upload batch is named after its uploader (photos-<userId>-<batch>, see photoBatch),
  // and the tagging page only opens a member's own batches: follow the account to its new id,
  // in the change set and in the origin that remembers it.
  for (const field of ['changeSet', 'origin']) {
    const batch = parsePhotoBatch(data[field])
    if (!batch) continue
    const user = mapped(ids, 'users', batch.userId) ?? options.fallbackUser
    if (user !== undefined) data[field] = photoBatch(user, batch.batch) ?? data[field]
  }
  return result
}

/** A Lexical node as stored: only the parts that can hold a record id matter here. */
interface LexicalNode {
  type?: string
  children?: LexicalNode[]
  relationTo?: unknown
  value?: unknown
  fields?: { linkType?: unknown; doc?: { relationTo?: unknown; value?: unknown } | null } | null
  [key: string]: unknown
}

const isEditorState = (value: unknown): value is { root: LexicalNode } =>
  typeof value === 'object' && value !== null && typeof (value as { root?: unknown }).root === 'object'

const isSlug = (value: unknown): value is BackupSlug => (RESTORE_ORDER as readonly unknown[]).includes(value)

/**
 * Rich text with its record ids pointed at the new site. Upload and
 * relationship nodes whose record wasn't restored are removed; an internal
 * link to one keeps its text without the link. Nothing the wiki's own
 * editors write has ids (links to people are /p/<slug> URLs), but the
 * Payload admin editor could add them before its upload and relationship
 * features were turned off.
 */
function remapNodes(nodes: LexicalNode[], ids: IdMap, drop: (old: Value) => void): LexicalNode[] {
  const out: LexicalNode[] = []
  for (const node of nodes) {
    let next = node
    if ((node.type === 'upload' || node.type === 'relationship') && isSlug(node.relationTo)) {
      const id = mapped(ids, node.relationTo, node.value)
      if (id === undefined) {
        drop(node.value)
        continue
      }
      next = { ...node, value: id }
    } else if ((node.type === 'link' || node.type === 'autolink') && node.fields?.linkType === 'internal') {
      const doc = node.fields.doc
      const id = doc && isSlug(doc.relationTo) ? mapped(ids, doc.relationTo, doc.value) : undefined
      if (id === undefined) {
        drop(doc?.value)
        out.push(...remapNodes(node.children ?? [], ids, drop))
        continue
      }
      next = { ...node, fields: { ...node.fields, doc: { ...doc, value: id } } }
    }
    if (Array.isArray(next.children)) next = { ...next, children: remapNodes(next.children, ids, drop) }
    out.push(next)
  }
  return out
}

/**
 * The ids a Tell the wiki submission keeps in its JSON, for the new site.
 * `applied` lists the records it changed, by id, so its Undo can put their
 * fields back; those ids are remapped like any relationship (people and
 * articles are restored before submissions), and a change to a record that
 * wasn't restored is dropped, since there's nothing left to put back. What
 * it created is found by its `changeSet`, which restored records keep, so
 * Undo removes exactly those. In `proposal`, a person Claude matched to the
 * family list (`existingId`) is pointed at the restored person, or becomes
 * unmatched if they weren't restored, so a submission still waiting for
 * review never offers to update the wrong person. Returns what was dropped.
 */
export function remapTellSubmission(data: Record<string, unknown>, ids: IdMap): { field: string; id: string }[] {
  const dropped: { field: string; id: string }[] = []
  const applied = data.applied as { updated?: unknown } | null | undefined
  if (applied && typeof applied === 'object' && Array.isArray(applied.updated)) {
    const updated: unknown[] = []
    for (const change of applied.updated as { collection?: unknown; id?: unknown }[]) {
      const slug = change?.collection === 'people' || change?.collection === 'articles' ? change.collection : undefined
      const id = slug ? mapped(ids, slug, change.id) : undefined
      if (id === undefined) dropped.push({ field: 'applied', id: String(change?.id) })
      else updated.push({ ...change, id })
    }
    data.applied = { ...applied, updated }
  }
  const proposal = data.proposal as { people?: unknown } | null | undefined
  if (proposal && typeof proposal === 'object' && Array.isArray(proposal.people)) {
    data.proposal = {
      ...proposal,
      people: (proposal.people as { existingId?: unknown }[]).map((p) => {
        if (p?.existingId == null) return p
        const id = mapped(ids, 'people', p.existingId)
        if (id === undefined) {
          dropped.push({ field: 'proposal', id: String(p.existingId) })
          return { ...p, existingId: null as number | null, matchConfidence: null as string | null }
        }
        return { ...p, existingId: id }
      }),
    }
  }
  return dropped
}

/**
 * Versions in the order they were saved, so the last one inserted is the
 * latest (Payload marks older ones as not latest by `updatedAt`).
 */
export function versionsInOrder<T extends { id: number | string; updatedAt: string }>(versions: T[]): T[] {
  return [...versions].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || Number(a.id) - Number(b.id))
}

/**
 * Comments in an order where a reply never comes before the comment it
 * answers (ids grow over time, but don't rely on it).
 */
export function repliesAfterParents<T extends { id: number | string; parent?: unknown }>(comments: T[]): T[] {
  const byId = new Map(comments.map((c) => [String(c.id), c]))
  const done = new Set<string>()
  const out: T[] = []
  const visit = (c: T, path: Set<string>) => {
    const key = String(c.id)
    if (done.has(key) || path.has(key)) return
    path.add(key)
    const parent = byId.get(String(idOf(c.parent)))
    if (parent) visit(parent, path)
    done.add(key)
    out.push(c)
  }
  for (const c of [...comments].sort((a, b) => Number(a.id) - Number(b.id))) visit(c, new Set())
  return out
}
