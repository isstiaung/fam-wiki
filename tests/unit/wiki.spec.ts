import type { Payload } from 'payload'
import { afterEach, describe, expect, it } from 'vitest'

import { categoriesFor, categoryTitle, inCategory } from '@/lib/categories'
import { formatFuzzyDate, formatLifespan } from '@/lib/family/format'
import type { PersonSummary } from '@/lib/family/load'
import { familyToday, onThisDay } from '@/lib/mainPage'
import {
  excerpt,
  headingId,
  headings,
  linkedSlugs,
  makeResolver,
  resolveWikiLinks,
  type EditorState,
} from '@/lib/wikiLinks'
import { t } from './translator'

const people = [
  { slug: 'shankar-ab12', displayName: 'Shankar', nicknames: ['Shanku'] },
  { slug: 'kamakshi-x1', displayName: 'Kamakshi', nicknames: ['Paati'] },
  { slug: 'ravi-1', displayName: 'Ravi', nicknames: [] },
  { slug: 'ravi-2', displayName: 'Ravi', nicknames: [] },
]
const resolve = makeResolver(people)

type Node = EditorState['root']
const text = (value: string, format = 0): Node => ({ type: 'text', text: value, format, version: 1 })
const paragraph = (...children: Node[]): Node => ({ type: 'paragraph', children })
const state = (...children: Node[]): EditorState => ({ root: { type: 'root', children } })

describe('makeResolver', () => {
  it('finds people by name, nickname or slug, ignoring case and spaces', () => {
    expect(resolve('shankar')).toEqual({ slug: 'shankar-ab12', name: 'Shankar' })
    expect(resolve('Shanku')?.slug).toBe('shankar-ab12')
    expect(resolve('  PAATI ')?.slug).toBe('kamakshi-x1')
    expect(resolve('ravi-2')?.slug).toBe('ravi-2')
  })

  it("doesn't guess between two people with the same name", () => {
    expect(resolve('Ravi')).toBeUndefined()
    expect(resolve('Nobody')).toBeUndefined()
  })
})

describe('resolveWikiLinks', () => {
  const article = state(
    paragraph(
      text('Son of [[Shankar]] and [[Nobody Here]] and [[Paati|grandma]].', 1),
      { type: 'link', fields: { url: 'https://example.com' }, children: [text('[[Shankar]] inside')] },
    ),
  )
  const resolved = resolveWikiLinks(article, resolve)
  const children = (resolved.root.children![0] as { children: Record<string, unknown>[] }).children

  it('turns [[Name]] into links, keeping text formatting', () => {
    expect(children[0]).toMatchObject({ type: 'text', text: 'Son of ', format: 1 })
    expect(children[1]).toMatchObject({
      type: 'link',
      fields: { url: '/p/shankar-ab12', linkType: 'custom', newTab: false },
      children: [{ type: 'text', text: 'Shankar', format: 1 }],
    })
    expect(children[2]).toMatchObject({ text: ' and ' })
  })

  it('links unknown names to "add this person" (a red link)', () => {
    expect(children[3]).toMatchObject({
      type: 'link',
      fields: { url: '/people/new?name=Nobody%20Here' },
      children: [{ text: 'Nobody Here' }],
    })
  })

  it('shows the label from [[Name|label]]', () => {
    expect(children[5]).toMatchObject({
      fields: { url: '/p/kamakshi-x1' },
      children: [{ text: 'grandma' }],
    })
    expect(children[6]).toMatchObject({ text: '.' })
  })

  it('leaves text inside an existing link alone, and the original untouched', () => {
    expect(children[7]).toMatchObject({
      type: 'link',
      fields: { url: 'https://example.com' },
      children: [{ text: '[[Shankar]] inside' }],
    })
    const original = (article.root.children![0] as { children: { text?: string }[] }).children
    expect(original[0].text).toBe('Son of [[Shankar]] and [[Nobody Here]] and [[Paati|grandma]].')
  })
})

describe('linkedSlugs', () => {
  it('collects @-mention links and [[Name]] links, skipping ambiguous names and other sites', () => {
    const slugs = linkedSlugs(
      state(
        paragraph(
          { type: 'link', fields: { url: '/p/ravi-2?lang=ta#memories' }, children: [text('Ravi')] },
          { type: 'link', fields: { url: 'https://example.com/p/elsewhere' }, children: [text('x')] },
          text('Also [[Paati]] and [[Ravi]].'),
        ),
      ),
      resolve,
    )
    expect([...slugs].sort()).toEqual(['kamakshi-x1', 'ravi-2'])
  })

  it('handles an empty article', () => {
    expect(linkedSlugs(null, resolve).size).toBe(0)
  })
})

describe('headings', () => {
  it('lists headings in order with ids matching headingId', () => {
    const article = state(
      { type: 'heading', tag: 'h1', children: [text('Early life')] },
      paragraph(text('…')),
      {
        type: 'heading',
        tag: 'h2',
        children: [text('Years with '), { type: 'link', fields: { url: '/p/shankar-ab12' }, children: [text('Shankar')] }],
      },
    )
    expect(headings(article)).toEqual([
      { id: headingId('Early life', 0), text: 'Early life', level: 1 },
      { id: headingId('Years with Shankar', 1), text: 'Years with Shankar', level: 2 },
    ])
    expect(headingId('Early life', 0)).toBe('early-life-0')
  })

  it('keeps Indian-script headings readable in ids', () => {
    expect(headingId('ஆரம்ப வாழ்க்கை', 2)).toBe('ஆரம்ப-வாழ்க்கை-2')
  })
})

describe('excerpt', () => {
  it('joins paragraphs, skips headings and shows wiki links as plain names', () => {
    const article = state(
      paragraph(text('Kumar', 1), text(' is the son of [[Venkatesan]] and [[Kamakshi|Paati]].')),
      { type: 'heading', tag: 'h2', children: [text('Family')] },
      paragraph(text('He married   [[Meena]].')),
    )
    expect(excerpt(article)).toBe('Kumar is the son of Venkatesan and Paati. He married Meena.')
  })

  it('cuts long text at a word and handles an empty article', () => {
    const long = state(paragraph(text('word '.repeat(100))))
    const cut = excerpt(long, 50)!
    expect(cut.endsWith('word…')).toBe(true)
    expect(cut.length).toBeLessThanOrEqual(51)
    expect(excerpt(null)).toBeUndefined()
    expect(excerpt(state({ type: 'heading', tag: 'h2', children: [text('Only a heading')] }))).toBeUndefined()
  })
})

describe('categories', () => {
  const year = (value: string, circa = false) => ({ value, precision: 'year' as const, circa })

  it('works out place, decade and living categories', () => {
    expect(categoriesFor({ nativePlace: ' Madurai ', birth: year('1968'), isLiving: true }, t)).toEqual([
      { slug: 'from-madurai', title: 'People from Madurai' },
      { slug: 'born-1960s', title: 'Born in the 1960s' },
      { slug: 'living', title: 'Living' },
    ])
    expect(categoriesFor({ birth: null, isLiving: false }, t)).toEqual([{ slug: 'in-memory', title: 'In memory' }])
  })

  it('only gives a decade when the date certainly falls in it', () => {
    const decades = (birth: Parameters<typeof categoriesFor>[0]['birth']) =>
      categoriesFor({ birth, isLiving: true }, t).filter((c) => c.slug.startsWith('born-'))
    expect(decades(year('1965', true))).toEqual([{ slug: 'born-1960s', title: 'Born in the 1960s' }])
    expect(decades(year('1969', true))).toEqual([]) // 1967–1971 spans two decades
    expect(decades({ value: '1950', precision: 'decade' })).toEqual([{ slug: 'born-1950s', title: 'Born in the 1950s' }])
  })

  it('checks membership and recovers titles from slugs', () => {
    const shankar = { nativePlace: 'Madurai', birth: year('1960'), isLiving: true }
    expect(inCategory(shankar, 'from-madurai')).toBe(true)
    expect(inCategory(shankar, 'in-memory')).toBe(false)
    expect(categoryTitle('living', t)).toBe('Living')
    expect(categoryTitle('in-memory', t)).toBe('In memory')
    expect(categoryTitle('born-1950s', t)).toBe('Born in the 1950s')
    expect(categoryTitle('from-madurai', t, shankar)).toBe('People from Madurai')
    expect(categoryTitle('from-madurai', t)).toBeUndefined()
    expect(categoryTitle('nonsense', t)).toBeUndefined()
  })
})

describe('formatFuzzyDate', () => {
  it('writes dates as precisely as they are known', () => {
    expect(formatFuzzyDate({ value: '1968-04-12', precision: 'day' }, t)).toBe('12 Apr 1968')
    expect(formatFuzzyDate({ value: '1968-04', precision: 'month' }, t)).toBe('Apr 1968')
    expect(formatFuzzyDate({ value: '1968', precision: 'year', circa: true }, t)).toBe('c. 1968')
    expect(formatFuzzyDate({ value: '1965', precision: 'decade' }, t)).toBe('1960s')
    expect(formatFuzzyDate(null, t)).toBeUndefined()
  })

  it('writes lifespans', () => {
    const y = (value: string) => ({ value, precision: 'year' as const })
    expect(formatLifespan(y('1928'), { value: '2005-10-26', precision: 'day' }, false, t)).toBe('1928 – 26 Oct 2005')
    expect(formatLifespan(null, y('2005'), false, t)).toBe('? – 2005')
    expect(formatLifespan(y('1928'), null, false, t)).toBe('1928 –')
    expect(formatLifespan(y('1958'), null, true, t)).toBe('b. 1958')
    expect(formatLifespan(null, null, true, t)).toBeUndefined()
  })
})

describe('familyToday', () => {
  afterEach(() => {
    delete process.env.DISPLAY_TIMEZONE
  })

  it('uses the family’s time zone (India by default)', () => {
    const late = new Date('2026-10-25T20:00:00Z') // 01:30 on 26 Oct in India
    expect(familyToday(late)).toEqual({ year: 2026, month: 10, day: 26 })
    process.env.DISPLAY_TIMEZONE = 'UTC'
    expect(familyToday(late)).toEqual({ year: 2026, month: 10, day: 25 })
    process.env.DISPLAY_TIMEZONE = 'America/Los_Angeles'
    expect(familyToday(late)).toEqual({ year: 2026, month: 10, day: 25 })
  })
})

describe('on this day', () => {
  const someone = (id: string, isLiving: boolean, death: PersonSummary['death'] = null): PersonSummary => ({
    id,
    slug: id,
    displayName: id,
    nicknames: [],
    birth: null,
    death,
    isLiving,
  })
  const married = (personA: number, personB: number, extra = {}) => ({ personA, personB, start: { value: '1975-11-12', precision: 'day' }, ...extra })

  it('keeps wedding anniversaries for couples who are both living', async () => {
    const index = new Map(
      [
        someone('1', false, { value: '2005', precision: 'year', circa: true }), // Thatha, died
        someone('2', true), // Paati
        someone('3', true),
        someone('4', true),
        someone('5', false), // died, date unknown
        someone('6', true),
        someone('7', true),
        someone('8', true),
      ].map((p) => [p.id, p]),
    )
    const payload = {
      find: async () => ({ docs: [married(1, 2), married(3, 4), married(5, 6), married(7, 8, { endReason: 'divorce' })] }),
    } as unknown as Payload
    const occasions = await onThisDay(payload, index, 7, new Date('2026-11-10T06:00:00Z'))
    // Not Thatha and Paati's (nobody recorded the marriage as ended by his death), nor a divorced couple's.
    expect(occasions).toEqual([
      { month: 11, day: 12, inDays: 2, kind: 'anniversary', years: 51, people: [{ name: '3', slug: '3' }, { name: '4', slug: '4' }] },
    ])
  })
})
