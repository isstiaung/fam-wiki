import { markdownToHTML } from '@blocknote/core'
import { describe, expect, it } from 'vitest'

import { shieldMarkdown } from '@/lib/editorMarkdown'

// The first half of what the article editor does with Markdown (BlockNote's
// own parser, Markdown to HTML; the second half needs a browser and is in
// tests/e2e/editorHtml.e2e.spec.ts).

const at = (file: string) => `http://beacon.invalid/${file}`

/** Text a writer can leave in an article that the parser would turn into something the browser loads. */
const LOADS = [
  `<img src="${at('a.png')}">`,
  `<video src="${at('b.mp4')}"></video>`,
  `Hello <video src="${at('c.mp4')}" autoplay> there`,
  `inline <img src="${at('d.png')}"> html and <audio src="${at('e.mp3')}" autoplay></audio>`,
  `![photo](${at('f.png')})`,
  `![clip](${at('g.mp4')})`,
  `text ![a](<${at('h.png')}> "t") and ![ b ]( ${at('i.png')} )`,
  `<div><img src="${at('j.png')}"></div>`,
  `<iframe src="${at('k.html')}"></iframe>`,
  `<svg><image href="${at('l.png')}"/></svg>`,
  `<picture><source srcset="${at('m.png')}"><img src="${at('n.png')}"></picture>`,
  `<IMG SRC=${at('o.png')}>`,
  `<img\nsrc="${at('p.png')}">`,
  `| a | b |\n| - | - |\n| <img src="${at('q.png')}"> | ![t](${at('r.png')}) |`,
  `- <img src="${at('s.png')}">\n- ![w](${at('t.png')})`,
  `> <video src="${at('u.mp4')}" autoplay>`,
  `> !\n> [x](${at('v.png')})\n\n!\n[y](${at('w.png')})`,
  `[![z](${at('x.png')})](https://example.com/z)`,
  `**![bold](${at('y.png')})** and _<img src="${at('z.png')}">_`,
  `\\\\![escaped](${at('aa.png')})`,
  `<link rel="stylesheet" href="${at('bb.css')}"><style>@import "${at('cc.css')}";</style>`,
  `<object data="${at('dd.swf')}"></object><embed src="${at('ee.swf')}">`,
  `<body background="${at('ff.png')}"><table background="${at('gg.png')}"><tr><td>x</td></tr></table>`,
  `<input type="image" src="${at('hh.png')}"><video poster="${at('ii.png')}"></video>`,
  `<p style="background:url(${at('jj.png')})">styled</p>`,
  `<!-- --><img src="${at('kk.png')}"><![CDATA[x]]><?pi ?>`,
]

/** The tags the parser writes itself for Markdown, with the attributes it gives them; none loads anything when shown. */
const PLAIN = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 's', 'pre', 'br', 'hr', 'blockquote', 'ul', 'li', 'table', 'thead', 'tbody', 'tr']
const OWN_TAGS: Record<string, string[]> = {
  ...Object.fromEntries(PLAIN.map((tag): [string, string[]] => [tag, []])),
  // A link's address loads when clicked, not when shown.
  a: ['href', 'title'],
  code: ['data-language'],
  ol: ['start'],
  th: ['align'],
  td: ['align'],
  input: ['type', 'disabled', 'checked'],
}
/** Every tag in the HTML that isn't one of the parser's own, or has an attribute those never have. */
function foreign(html: string) {
  const found: string[] = []
  for (const [whole, name, attributes] of html.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|[^>"])*)>/g)) {
    const allowed = OWN_TAGS[name.toLowerCase()]
    const names = [...attributes.matchAll(/([^\s"=/]+)(?:="[^"]*")?/g)].map((m) => m[1].toLowerCase())
    if (!allowed || names.some((attribute) => !allowed.includes(attribute))) found.push(whole)
    if (name.toLowerCase() === 'input' && !attributes.includes('type="checkbox"')) found.push(whole)
  }
  return found
}

describe('Markdown on its way into the article editor', () => {
  it('without the shield, the parser writes the tags that load the writer’s address', () => {
    expect(markdownToHTML(LOADS[0])).toContain(`<img src="${at('a.png')}"`)
    expect(markdownToHTML(LOADS[1])).toContain(`<video src="${at('b.mp4')}"`)
    expect(markdownToHTML(LOADS[4])).toContain(`<img src="${at('f.png')}"`)
    expect(markdownToHTML(LOADS[5])).toContain(`<video src="${at('g.mp4')}"`)
  })

  it.each(LOADS)('shielded, %j becomes only the parser’s own tags, with nothing to load', (markdown) => {
    const shielded = shieldMarkdown(markdown)
    expect(shielded.markdown).not.toMatch(/[<!]/)
    const html = markdownToHTML(shielded.markdown)
    expect(foreign(html)).toEqual([])
    // Every `<` left is the start of one of those tags: what was written is text.
    expect(html.replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*((?:"[^"]*"|[^>"])*)>/g, '')).not.toContain('<')
  })

  it('the check itself notices tags and attributes that load something', () => {
    expect(foreign('<p>fine <a href="https://example.com" title="t">x</a></p><ol start="3"><li><input type="checkbox" disabled checked><p>x</p></li></ol>')).toEqual([])
    expect(foreign('<p><img src="x"></p>')).toEqual(['<img src="x">'])
    expect(foreign('<p style="background:url(x)">x</p>')).toEqual(['<p style="background:url(x)">'])
    expect(foreign('<a href="x" ping="y">x</a>')).toEqual(['<a href="x" ping="y">'])
    expect(foreign('<input type="image" src="x">')).toHaveLength(2)
    expect(foreign('<video src="x" controls></video>')).toEqual(['<video src="x" controls>', '</video>'])
  })

  it('puts every character back, as text, in whatever the parser returned', () => {
    const markdown = 'Wow! 2 < 3, <b>not bold</b> and ![photo](https://example.com/a.png). See [this!](https://example.com/wow!/a<b).'
    const shielded = shieldMarkdown(markdown)
    expect(shielded.restore(shielded.markdown)).toBe(markdown)

    const [lessThan, bang] = [shielded.markdown[markdown.indexOf('<')], shielded.markdown[markdown.indexOf('!')]]
    // The shape of BlockNote's blocks: nested content, link addresses, table cells.
    const blocks = [
      {
        id: 'one',
        type: 'paragraph',
        props: { level: 1, checked: false },
        content: [
          { type: 'text', text: `Wow${bang} 2 ${lessThan} 3`, styles: { bold: true } },
          { type: 'link', href: `https://example.com/wow${encodeURIComponent(bang)}/a${encodeURIComponent(lessThan).toLowerCase()}b`, content: [{ type: 'text', text: `this${bang}`, styles: {} }] },
        ],
        children: [{ id: 'two', type: 'table', content: { type: 'tableContent', rows: [{ cells: [{ content: [{ type: 'text', text: `${lessThan}td>` }] }] }] } }],
      },
    ]
    expect(shielded.restore(blocks)).toEqual([
      {
        id: 'one',
        type: 'paragraph',
        props: { level: 1, checked: false },
        content: [
          { type: 'text', text: 'Wow! 2 < 3', styles: { bold: true } },
          { type: 'link', href: 'https://example.com/wow!/a<b', content: [{ type: 'text', text: 'this!', styles: {} }] },
        ],
        children: [{ id: 'two', type: 'table', content: { type: 'tableContent', rows: [{ cells: [{ content: [{ type: 'text', text: '<td>' }] }] }] } }],
      },
    ])
  })

  it('uses stand-ins the article doesn’t already contain', () => {
    const markdown = 'private use \ue000\ue001\ue003 already here < and ! and ![x]'
    const shielded = shieldMarkdown(markdown)
    expect(shielded.markdown).toBe('private use \ue000\ue001\ue003 already here \ue002 and \ue004 and \ue004\ue005x]')
    expect(shielded.restore(shielded.markdown)).toBe(markdown)
  })

  it('leaves ordinary Markdown to mean what it meant', () => {
    const markdown = [
      '# Early life',
      'Born in **Madurai**, the _eldest_ of ~~four~~ five. See [the town](https://example.com/ok "Madurai") and `code`.',
      '- one\n- two\n  - nested\n\n1. first\n2. second',
      '> a quote',
      '| a | b |\n| - | - |\n| 1 | 2 |',
      '```\ncode block\n```',
      '[[Venkatesan]] and [Priya](/p/priya)',
    ].join('\n\n')
    const shielded = shieldMarkdown(markdown)
    expect(shielded.markdown).toBe(markdown)
    // With the characters in: the same HTML as before, once they're put back (text is escaped, as it always was).
    const withBoth = `${markdown}\n\nWhat a day! 2 < 3, and \`a<b\`.`
    const html = markdownToHTML(shieldMarkdown(withBoth).markdown)
    expect(shieldMarkdown(withBoth).restore(html)).toBe(markdownToHTML(withBoth).replaceAll('&lt;', '<'))
  })
})
