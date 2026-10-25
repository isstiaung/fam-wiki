/**
 * Wiki links in articles. Writers can link a relative two ways: an @-mention
 * in the editor (a normal link to /p/<slug>) or by typing [[Name]]. Both
 * count for "What links here"; [[Name]] is turned into a real link when the
 * page is rendered, or a red link to add them if nobody matches yet.
 */

type Node = {
  type?: string
  text?: string
  children?: Node[]
  fields?: { url?: string; [key: string]: unknown }
  [key: string]: unknown
}
export interface EditorState {
  root: Node
}

export interface LinkTarget {
  slug: string
  name: string
}

/** Finds a person by name, nickname or slug; undefined if none or ambiguous. */
export type Resolver = (name: string) => LinkTarget | undefined

const WIKI_LINK = /\[\[([^\][|]+)(?:\|([^\]]+))?\]\]/g

export function makeResolver(
  people: { slug: string; displayName: string; nicknames: string[] }[],
): Resolver {
  const byKey = new Map<string, LinkTarget | null>()
  const add = (key: string, target: LinkTarget) => {
    const k = key.trim().toLowerCase()
    if (!k) return
    // Two people with the same name: don't guess.
    byKey.set(k, byKey.has(k) && byKey.get(k)?.slug !== target.slug ? null : target)
  }
  for (const p of people) {
    const target = { slug: p.slug, name: p.displayName }
    add(p.displayName, target)
    add(p.slug, target)
    for (const n of p.nicknames) add(n, target)
  }
  return (name) => byKey.get(name.trim().toLowerCase()) ?? undefined
}

const linkNode = (url: string, text: Node): Node => ({
  type: 'link',
  version: 3,
  direction: null,
  format: '',
  indent: 0,
  fields: { linkType: 'custom', newTab: false, url },
  children: [text],
})

function splitText(node: Node, resolve: Resolver): Node[] {
  const text = node.text ?? ''
  if (!text.includes('[[')) return [node]
  const out: Node[] = []
  let last = 0
  for (const match of text.matchAll(WIKI_LINK)) {
    const [whole, target, label] = match
    if (match.index > last) out.push({ ...node, text: text.slice(last, match.index) })
    const person = resolve(target)
    const shown = { ...node, text: (label ?? target).trim() }
    out.push(
      linkNode(person ? `/p/${person.slug}` : `/people/new?name=${encodeURIComponent(target.trim())}`, shown),
    )
    last = match.index + whole.length
  }
  if (last < text.length) out.push({ ...node, text: text.slice(last) })
  return out
}

function mapChildren(node: Node, resolve: Resolver): Node {
  if (!node.children) return node
  // Text inside an existing link stays as written.
  if (node.type === 'link' || node.type === 'autolink') return node
  return {
    ...node,
    children: node.children.flatMap((child) =>
      child.type === 'text' ? splitText(child, resolve) : [mapChildren(child, resolve)],
    ),
  }
}

/** A copy of the article with [[Name]] turned into links. */
export function resolveWikiLinks<T extends EditorState>(state: T, resolve: Resolver): T {
  return { ...state, root: mapChildren(state.root, resolve) }
}

function walk(node: Node, visit: (node: Node) => void) {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

/** Slugs of everyone the article links to, by @-mention or [[Name]]. */
export function linkedSlugs(state: EditorState | null | undefined, resolve: Resolver): Set<string> {
  const slugs = new Set<string>()
  if (!state?.root) return slugs
  walk(state.root, (node) => {
    const url = node.fields?.url
    if ((node.type === 'link' || node.type === 'autolink') && url?.startsWith('/p/')) {
      slugs.add(url.slice(3).split(/[?#]/)[0])
    }
    if (node.type === 'text' && node.text?.includes('[[')) {
      for (const [, target] of node.text.matchAll(WIKI_LINK)) {
        const person = resolve(target)
        if (person) slugs.add(person.slug)
      }
    }
  })
  return slugs
}

export interface Heading {
  id: string
  text: string
  level: number
}

/** All the text inside a node. */
export const plainText = (node: Node): string => node.text ?? (node.children ?? []).map(plainText).join('')

/**
 * The opening paragraphs as plain text, for previews: headings skipped and
 * [[Name|label]] shown as its label. Cut at a word boundary near `max`.
 */
export function excerpt(state: EditorState | null | undefined, max = 260): string | undefined {
  const paragraphs = (state?.root?.children ?? [])
    .filter((node) => node.type === 'paragraph')
    .map((node) => plainText(node).replace(WIKI_LINK, (_, target: string, label?: string) => (label ?? target).trim()))
    .map((text) => text.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const text = paragraphs.join(' ')
  if (!text) return undefined
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  return `${cut.slice(0, cut.lastIndexOf(' ') > max * 0.6 ? cut.lastIndexOf(' ') : max).replace(/[\s,;:.]+$/, '')}…`
}

export const headingId = (text: string, index: number) =>
  `${text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Mark}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '') || 'section'}-${index}`

/** Headings in reading order, for the contents box. Pass the same (resolved) state as ArticleBody so ids match. */
export function headings(state: EditorState | null | undefined): Heading[] {
  const found: Heading[] = []
  if (!state?.root) return found
  walk(state.root, (node) => {
    if (node.type === 'heading') {
      const tag = String(node.tag ?? 'h2')
      const text = plainText(node)
      found.push({ id: headingId(text, found.length), text, level: Number(tag.slice(1)) || 2 })
    }
  })
  return found
}
