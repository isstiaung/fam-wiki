import type { FamilyData, FuzzyDate, Gender, ParentKind, PartnershipEnd } from '@/lib/family/types'

/**
 * A made-up family used by the kinship tests and the dev seed.
 *
 * Arjun's father Kumar's side: Ravi (elder), Lakshmi, Kumar, Suresh (younger),
 * Mani (no birth date). His mother Meena's side: Vasantha (elder), Shankar,
 * Meena, Usha (younger, divorced from Mohan). Shankar and Radha have a
 * daughter, Nithya. Arjun married Kavya, the daughter of Natarajan and Sudha, a
 * separate family from Tirunelveli; their daughter is Aditi. Suresh and
 * Geetha adopted Bala, who was born to Lakshmi and Raman.
 */
export interface SamplePerson {
  key: string
  givenName: string
  gender: Gender
  /** A year, or an exact "YYYY-MM-DD" date, or a fuzzy date as stored. */
  born?: number | string | FuzzyDate
  died?: number | string | FuzzyDate
  nicknames?: string[]
  isLiving?: boolean
  nativePlace?: string
  currentLocation?: string
  occupation?: string
  // The rest are only used by the worst-case seed (worstFamily.ts).
  familyName?: string
  /** Defaults to given name + family name. */
  displayName?: string
  isPlaceholder?: boolean
  birthOrder?: number
  education?: string
  phone?: string
  email?: string
  address?: string
  placesLived?: { place: string; years?: string }[]
}

/** A sample date as a fuzzy date: year precision for a year, day precision for YYYY-MM-DD. */
export function sampleDate(value: number | string | FuzzyDate): FuzzyDate {
  if (typeof value === 'object') return value
  const text = String(value)
  return {
    value: text,
    precision: /^\d{4}-\d{2}-\d{2}$/.test(text) ? 'day' : /^\d{4}-\d{2}$/.test(text) ? 'month' : 'year',
  }
}

export const samplePeople: SamplePerson[] = [
  {
    key: 'thatha',
    givenName: 'Venkatesan',
    gender: 'male',
    born: 1928,
    died: '2005-10-26',
    nicknames: ['Thatha'],
    isLiving: false,
    nativePlace: 'Madurai',
    occupation: 'Schoolteacher',
  },
  {
    key: 'paati',
    givenName: 'Kamakshi',
    gender: 'female',
    born: 1932,
    nicknames: ['Paati'],
    nativePlace: 'Madurai',
    currentLocation: 'Chennai',
  },
  { key: 'ravi', givenName: 'Ravi', gender: 'male', born: 1955 },
  { key: 'lakshmi', givenName: 'Lakshmi', gender: 'female', born: 1957 },
  { key: 'kumar', givenName: 'Kumar', gender: 'male', born: 1958, nativePlace: 'Madurai', occupation: 'Civil engineer' },
  { key: 'suresh', givenName: 'Suresh', gender: 'male', born: 1962 },
  { key: 'mani', givenName: 'Mani', gender: 'male' },
  { key: 'kamala', givenName: 'Kamala', gender: 'female', born: 1958 },
  { key: 'karthik', givenName: 'Karthik', gender: 'male', born: 1984 },
  { key: 'geetha', givenName: 'Geetha', gender: 'female', born: 1965 },
  { key: 'vijay', givenName: 'Vijay', gender: 'male', born: 1995 },
  { key: 'raman', givenName: 'Raman', gender: 'male', born: 1952 },
  { key: 'anand', givenName: 'Anand', gender: 'male', born: 1992 },
  { key: 'bala', givenName: 'Bala', gender: 'male', born: 1998 },
  { key: 'ammaThatha', givenName: 'Srinivasan', gender: 'male', born: 1930, died: 1999, isLiving: false, nativePlace: 'Thanjavur' },
  { key: 'ammaPaati', givenName: 'Saraswathi', gender: 'female', born: 1934 },
  { key: 'vasantha', givenName: 'Vasantha', gender: 'female', born: 1957 },
  {
    key: 'shankar',
    givenName: 'Shankar',
    gender: 'male',
    born: 1960,
    nativePlace: 'Thanjavur',
    currentLocation: 'Coimbatore',
    occupation: 'Textile merchant',
  },
  { key: 'meena', givenName: 'Meena', gender: 'female', born: '1963-10-28', nativePlace: 'Thanjavur' },
  { key: 'usha', givenName: 'Usha', gender: 'female', born: 1966 },
  { key: 'radha', givenName: 'Radha', gender: 'female', born: 1964 },
  { key: 'nithya', givenName: 'Nithya', gender: 'female', born: 1994 },
  { key: 'natarajan', givenName: 'Natarajan', gender: 'male', born: 1961, nativePlace: 'Tirunelveli' },
  { key: 'sudha', givenName: 'Sudha', gender: 'female', born: 1965 },
  { key: 'kavya', givenName: 'Kavya', gender: 'female', born: 1992 },
  { key: 'mohan', givenName: 'Mohan', gender: 'male', born: 1962 },
  { key: 'divya', givenName: 'Divya', gender: 'female', born: 1987 },
  { key: 'arjun', givenName: 'Arjun', gender: 'male', born: 1990 },
  { key: 'priya', givenName: 'Priya', gender: 'female', born: 1993 },
  { key: 'aditi', givenName: 'Aditi', gender: 'female', born: '2020-10-25', nicknames: ['Chellam'] },
]

export const sampleParents: { parents: string[]; children: string[]; kind?: ParentKind }[] = [
  { parents: ['thatha', 'paati'], children: ['ravi', 'lakshmi', 'kumar', 'suresh', 'mani'] },
  { parents: ['ravi', 'kamala'], children: ['karthik'] },
  { parents: ['suresh', 'geetha'], children: ['vijay'] },
  { parents: ['lakshmi', 'raman'], children: ['anand', 'bala'] },
  { parents: ['suresh', 'geetha'], children: ['bala'], kind: 'adoptive' },
  { parents: ['ammaThatha', 'ammaPaati'], children: ['vasantha', 'shankar', 'meena', 'usha'] },
  { parents: ['shankar', 'radha'], children: ['nithya'] },
  { parents: ['natarajan', 'sudha'], children: ['kavya'] },
  { parents: ['kumar', 'meena'], children: ['divya', 'arjun', 'priya'] },
  { parents: ['arjun', 'kavya'], children: ['aditi'] },
]

export const samplePartnerships: { a: string; b: string; endReason?: PartnershipEnd; start?: string }[] = [
  { a: 'thatha', b: 'paati', endReason: 'death' },
  { a: 'ravi', b: 'kamala' },
  { a: 'suresh', b: 'geetha' },
  { a: 'lakshmi', b: 'raman' },
  { a: 'ammaThatha', b: 'ammaPaati', endReason: 'death' },
  { a: 'shankar', b: 'radha' },
  { a: 'natarajan', b: 'sudha' },
  { a: 'usha', b: 'mohan', endReason: 'divorce' },
  { a: 'kumar', b: 'meena', start: '1985-10-30' },
  { a: 'arjun', b: 'kavya' },
]

/** The sample family as graph data, keyed by `key`. */
export function sampleFamilyData(): FamilyData {
  return {
    people: samplePeople.map((p) => ({
      id: p.key,
      gender: p.gender,
      birth: p.born ? sampleDate(p.born) : null,
    })),
    parentLinks: sampleParents.flatMap(({ parents, children, kind = 'biological' }) =>
      parents.flatMap((parentId) => children.map((childId) => ({ parentId, childId, kind }))),
    ),
    partnerships: samplePartnerships.map(({ a, b, endReason }) => ({ aId: a, bId: b, endReason })),
  }
}

/**
 * Sample articles (Markdown, with [[Name]] wiki links) and posts, so a fresh
 * dev database looks like a lived-in wiki. The e2e tests write Venkatesan's and
 * Radha's articles themselves, so those two stay empty; avoid the phrases the
 * tests search for ("Madurai trip", "kalasam", "Vaigai", "Kumbakonam").
 */
export const sampleArticles: { person: string; markdown: string }[] = [
  {
    person: 'kumar',
    markdown: `**Kumar** is a civil engineer, the third child of [[Venkatesan]] and [[Kamakshi]]. He grew up in Madurai and spent most of his working life building bridges for the state highways department.

## Family

He married [[Meena]] on 30 October 1985. They have three children: [[Divya]], [[Arjun]] and [[Priya]].

## Work

His first posting was a road bridge near Dindigul, which he still points out every time the family drives past. He retired in 2018 and now spends his mornings in the garden.`,
  },
  {
    person: 'paati',
    markdown: `**Kamakshi**, Paati, was born in 1932 and grew up in Madurai. She married [[Venkatesan]] (Thatha), a schoolteacher, at eighteen, and they raised five children, among them [[Kumar]].

## Her kitchen

Paati's kitchen was the centre of the house. Her vathal kuzhambu is still the standard every other version is measured against, and nobody has managed to write the recipe down exactly.

## Kolam

She drew a kolam at the doorstep every morning for over seventy years, a new pattern for every festival. [[Priya]] and [[Divya]] learned from her.`,
  },
  {
    person: 'shankar',
    markdown: `**Shankar** runs the family's textile business in Coimbatore. He is the elder brother of [[Meena]] and the father of [[Nithya]].

## The business

He took over the shop from his father [[Srinivasan]] in 1984 and grew it from a single counter into two floors of silk and cotton.

## Family

He married [[Radha]], and their daughter [[Nithya]] now keeps the shop's accounts. Meena's children [[Divya]], [[Arjun]] and [[Priya]] spent their summer holidays in Coimbatore, mostly on his terrace.`,
  },
]

export const sampleEntries: {
  type: 'memory' | 'news'
  title: string
  body: string
  subjects: string[]
  source?: string
  /** For memories: when it happened. */
  when?: { value: string; precision: 'year' | 'decade'; circa?: boolean }
}[] = [
  {
    type: 'memory',
    title: 'The first car',
    body: 'Thatha bought a second-hand Ambassador in 1972 and drove it at twenty kilometres an hour, honking at every corner. The whole street came out to watch the first drive.',
    subjects: ['thatha'],
    source: 'paati',
    when: { value: '1972', precision: 'year', circa: true },
  },
  {
    type: 'memory',
    title: 'Margazhi mornings',
    body: 'Every Margazhi Paati was up before five, drawing the biggest kolam on the street while the radio played. We were allowed to fill in the colours if we were up in time.',
    subjects: ['paati', 'priya', 'divya'],
    when: { value: '1990', precision: 'decade' },
  },
  {
    type: 'memory',
    title: 'Cricket on the terrace',
    body: 'Shankar mama refereed every terrace cricket match the summer we stayed in Coimbatore, and somehow his team always won.',
    subjects: ['shankar', 'arjun'],
    when: { value: '1998', precision: 'year', circa: true },
  },
  {
    type: 'news',
    title: 'Aditi’s first day at school',
    body: 'Aditi started at her new school this June. She has already told her teacher about all her cousins.',
    subjects: ['aditi'],
  },
]
