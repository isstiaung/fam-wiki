import type { FamilyData, Gender, ParentKind, PartnershipEnd } from '@/lib/family/types'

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
  born?: number
  nicknames?: string[]
  isLiving?: boolean
}

export const samplePeople: SamplePerson[] = [
  { key: 'thatha', givenName: 'Venkatesan', gender: 'male', born: 1928, nicknames: ['Thatha'], isLiving: false },
  { key: 'paati', givenName: 'Kamakshi', gender: 'female', born: 1932, nicknames: ['Paati'] },
  { key: 'ravi', givenName: 'Ravi', gender: 'male', born: 1955 },
  { key: 'lakshmi', givenName: 'Lakshmi', gender: 'female', born: 1957 },
  { key: 'kumar', givenName: 'Kumar', gender: 'male', born: 1958 },
  { key: 'suresh', givenName: 'Suresh', gender: 'male', born: 1962 },
  { key: 'mani', givenName: 'Mani', gender: 'male' },
  { key: 'kamala', givenName: 'Kamala', gender: 'female', born: 1958 },
  { key: 'karthik', givenName: 'Karthik', gender: 'male', born: 1984 },
  { key: 'geetha', givenName: 'Geetha', gender: 'female', born: 1965 },
  { key: 'vijay', givenName: 'Vijay', gender: 'male', born: 1995 },
  { key: 'raman', givenName: 'Raman', gender: 'male', born: 1952 },
  { key: 'anand', givenName: 'Anand', gender: 'male', born: 1992 },
  { key: 'bala', givenName: 'Bala', gender: 'male', born: 1998 },
  { key: 'ammaThatha', givenName: 'Srinivasan', gender: 'male', born: 1930, isLiving: false },
  { key: 'ammaPaati', givenName: 'Saraswathi', gender: 'female', born: 1934 },
  { key: 'vasantha', givenName: 'Vasantha', gender: 'female', born: 1957 },
  { key: 'shankar', givenName: 'Shankar', gender: 'male', born: 1960 },
  { key: 'meena', givenName: 'Meena', gender: 'female', born: 1963 },
  { key: 'usha', givenName: 'Usha', gender: 'female', born: 1966 },
  { key: 'radha', givenName: 'Radha', gender: 'female', born: 1964 },
  { key: 'nithya', givenName: 'Nithya', gender: 'female', born: 1994 },
  { key: 'natarajan', givenName: 'Natarajan', gender: 'male', born: 1961 },
  { key: 'sudha', givenName: 'Sudha', gender: 'female', born: 1965 },
  { key: 'kavya', givenName: 'Kavya', gender: 'female', born: 1992 },
  { key: 'mohan', givenName: 'Mohan', gender: 'male', born: 1962 },
  { key: 'divya', givenName: 'Divya', gender: 'female', born: 1987 },
  { key: 'arjun', givenName: 'Arjun', gender: 'male', born: 1990 },
  { key: 'priya', givenName: 'Priya', gender: 'female', born: 1993 },
  { key: 'aditi', givenName: 'Aditi', gender: 'female', born: 2020, nicknames: ['Chellam'] },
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

export const samplePartnerships: { a: string; b: string; endReason?: PartnershipEnd }[] = [
  { a: 'thatha', b: 'paati', endReason: 'death' },
  { a: 'ravi', b: 'kamala' },
  { a: 'suresh', b: 'geetha' },
  { a: 'lakshmi', b: 'raman' },
  { a: 'ammaThatha', b: 'ammaPaati', endReason: 'death' },
  { a: 'shankar', b: 'radha' },
  { a: 'natarajan', b: 'sudha' },
  { a: 'usha', b: 'mohan', endReason: 'divorce' },
  { a: 'kumar', b: 'meena' },
  { a: 'arjun', b: 'kavya' },
]

/** The sample family as graph data, keyed by `key`. */
export function sampleFamilyData(): FamilyData {
  return {
    people: samplePeople.map((p) => ({
      id: p.key,
      gender: p.gender,
      birth: p.born ? { value: String(p.born), precision: 'year' } : null,
    })),
    parentLinks: sampleParents.flatMap(({ parents, children, kind = 'biological' }) =>
      parents.flatMap((parentId) => children.map((childId) => ({ parentId, childId, kind }))),
    ),
    partnerships: samplePartnerships.map(({ a, b, endReason }) => ({ aId: a, bId: b, endReason })),
  }
}
