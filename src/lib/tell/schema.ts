import { z } from 'zod'

import type { FuzzyDate } from '@/lib/family/types'

/**
 * The shape of a "Tell the wiki" proposal, as Claude returns it (structured
 * output) and the review form edits it. No API client here, so the review
 * form can use it in the browser.
 */

const quote = z
  .string()
  .describe('The exact words in the source this item comes from, copied in their original language and script.')
const uncertain = z
  .string()
  .nullable()
  .describe('Why this item is uncertain (inferred, ambiguous, hard to read), or null when the source states it plainly.')
const fuzzyDate = z
  .string()
  .nullable()
  .describe('A date as "1968-04-12", "1968-04", "1968" or "1960s", with "c. " in front when approximate. Null if not stated.')
const ref = z.string().describe('The ref of a person in `people`.')

export const FACT_FIELDS = [
  'birth',
  'death',
  'isLiving',
  'birthOrder',
  'nickname',
  'nativePlace',
  'currentLocation',
  'occupation',
  'education',
  'nakshatram',
  'rasi',
] as const
export type FactField = (typeof FACT_FIELDS)[number]

export const PARENT_KINDS = ['biological', 'adoptive', 'step', 'guardian'] as const
export const END_REASONS = ['death', 'divorce', 'separation'] as const
export const GENDERS = ['male', 'female', 'unknown'] as const

export const ProposedPerson = z.object({
  ref: z.string().describe('A short id for this person within the proposal, like "p1".'),
  existingId: z
    .number()
    .int()
    .nullable()
    .describe('The # number of this person in the family list, or null for someone who is not in it.'),
  matchConfidence: z
    .enum(['high', 'medium', 'low'])
    .nullable()
    .describe('How sure the match to existingId is. Null when existingId is null.'),
  matchReason: z
    .string()
    .nullable()
    .describe('The evidence for the match, or for keeping them separate from a similar family member.'),
  givenName: z.string().describe('Given name in Latin letters, spelled the way the family list spells names.'),
  familyName: z.string().nullable().describe('Surname or initial, as written. Null if not stated.'),
  gender: z.enum(GENDERS),
  quote,
  uncertain,
})

export const ProposedFact = z.object({
  person: ref,
  field: z.enum(FACT_FIELDS),
  value: z
    .string()
    .describe(
      'birth/death: a date as described for dates. isLiving: "yes" or "no". birthOrder: 1 for the eldest child. ' +
        'nakshatram/rasi: one of the listed names. Others: plain text.',
    ),
  quote,
  uncertain,
})

export const ProposedParentLink = z.object({
  parent: ref,
  child: ref,
  kind: z.enum(PARENT_KINDS),
  quote,
  uncertain,
})

export const ProposedPartnership = z.object({
  a: ref,
  b: ref,
  order: z.number().int().nullable().describe('1 for a first marriage, 2 for a second… Null if not stated.'),
  start: fuzzyDate,
  end: fuzzyDate,
  endReason: z.enum(END_REASONS).nullable(),
  quote,
  uncertain,
})

export const ProposedStory = z.object({
  about: z.array(ref).describe('Who the story is about.'),
  toldBy: ref.nullable().describe('Whose memory or words these are, if a family member; null if unknown.'),
  use: z
    .enum(['memory', 'article'])
    .describe('memory: an anecdote or event worth its own post. article: background for one person’s article.'),
  title: z.string().nullable().describe('A short title, in the language of the story. Null if none fits.'),
  text: z
    .string()
    .describe('The story in the source’s own words and language, lightly joined into readable prose. Never translated.'),
  occurredOn: fuzzyDate,
  quote,
  uncertain,
})

export const Proposal = z.object({
  summary: z.string().describe('One or two plain English sentences on what the source is and what it adds.'),
  people: z.array(ProposedPerson),
  facts: z.array(ProposedFact),
  parentLinks: z.array(ProposedParentLink),
  partnerships: z.array(ProposedPartnership),
  stories: z.array(ProposedStory),
})
export type Proposal = z.infer<typeof Proposal>
export type ProposedPerson = z.infer<typeof ProposedPerson>
export type ProposedFact = z.infer<typeof ProposedFact>

/** What the family list shows Claude about one person. */
export interface RosterPerson {
  id: number
  displayName: string
  givenName?: string | null
  familyName?: string | null
  nicknames: string[]
  gender: string
  birth: FuzzyDate | null
  death: FuzzyDate | null
  isLiving: boolean
  nativePlace?: string | null
  currentLocation?: string | null
  occupation?: string | null
  nakshatram?: string | null
  rasi?: string | null
}

export interface RosterFamily {
  people: RosterPerson[]
  parentLinks: { parentId: number; childId: number; kind: string }[]
  partnerships: { aId: number; bId: number; endReason?: string | null }[]
}

/** "1968", "c. 1950", "1960s": the form Claude is asked to answer in, and the review form shows. */
export function fuzzyText(date: FuzzyDate | null | undefined): string {
  if (!date?.value) return ''
  const text = date.precision === 'decade' ? `${date.value.slice(0, 4)}s` : date.value
  return date.circa ? `c. ${text}` : text
}

