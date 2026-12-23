/**
 * An article is text. Its Markdown comes back from the stored rich text with
 * whatever the writer typed still in it as text: `<img src="…">`,
 * `![photo](https://…)`. The page everyone reads shows that as the text it is.
 * The block editor's Markdown parser doesn't: it passes HTML through and
 * turns `![…](…)` into an image or video block, so the browser of whoever
 * opens the editor next (an admin reviewing the edit, say) fetches an address
 * the writer chose. That tells the writer when the article was opened and
 * from which IP address, and lets them show a picture nobody uploaded.
 *
 * The parser has no way to escape a `<` (and an escaped `\!` doesn't survive
 * the trip through the stored rich text), so instead it never sees one. Every
 * `<` and `!`, and the `[` of a `![`, is swapped for a character that means
 * nothing to it, and put back in the blocks it returns. HTML passthrough
 * needs a `<` and an image needs a `!`: with neither in the text, the parser
 * only writes its own tags, none of which load anything. (The `[` is so that
 * `![photo](…)` reads in the editor as it does on the page, as text, rather
 * than as "!" and a link.) Headings, lists, links, bold, tables and quotes
 * don't use `<` or `!`.
 *
 * No `payload` or DOM here: this runs in the browser and in unit tests.
 */

/** The characters taken out, each with what it's put back as. */
const SHIELDED = ['<', '!', '['] as const

/** Private-use characters that aren't in `text`, one to stand for each shielded character. */
function standIns(text: string): string[] {
  const free: string[] = []
  for (let code = 0xe000; free.length < SHIELDED.length; code++) {
    const char = String.fromCharCode(code)
    if (!text.includes(char)) free.push(char)
  }
  return free
}

export interface ShieldedMarkdown {
  /** The Markdown to give the editor's parser: no `<`, no `!`. */
  markdown: string
  /** Puts the characters back, in every string of what the parser returned (text, link addresses, table cells). */
  restore: <T>(parsed: T) => T
}

export function shieldMarkdown(markdown: string): ShieldedMarkdown {
  const [lessThan, bang, bracket] = standIns(markdown)
  const original = new Map<string, string>()
  for (const [index, standIn] of [lessThan, bang, bracket].entries()) {
    original.set(standIn, SHIELDED[index])
    // A link's address may come back percent-encoded.
    original.set(encodeURIComponent(standIn), SHIELDED[index])
  }
  const pattern = new RegExp([...original.keys()].join('|'), 'gi')

  const restore = <T>(parsed: T): T => {
    if (typeof parsed === 'string') return parsed.replace(pattern, (match) => original.get(match.toUpperCase()) ?? match) as T
    if (Array.isArray(parsed)) return parsed.map(restore) as T
    if (parsed && typeof parsed === 'object') {
      return Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, restore(value)])) as T
    }
    return parsed
  }

  return {
    markdown: markdown.replaceAll('![', bang + bracket).replaceAll('<', lessThan).replaceAll('!', bang),
    restore,
  }
}
