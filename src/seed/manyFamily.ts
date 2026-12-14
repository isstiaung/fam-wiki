import type { ParentKind, PartnershipEnd } from '@/lib/family/types'
import type { SamplePerson } from './sampleFamily'

/**
 * A big family (`pnpm seed many`): 1,000 people over six generations, for
 * checking the lists and the tree that show everyone at once. Same shape as
 * sampleFamily.ts, generated from name lists with a fixed seed so every run
 * gives the same family.
 */
export const MANY_PEOPLE = 1000

const MALE = [
  'Ramaswamy', 'Srinivasan', 'Venkatesan', 'Krishnan', 'Subramanian', 'Natarajan', 'Raghavan', 'Sundaram',
  'Balasubramanian', 'Balakrishnan', 'Sivakumar', 'Anand', 'Karthik', 'Arjun', 'Vijay', 'Mani', 'Bala', 'Ravi',
  'Venkata Ramana', 'Satyanarayana', 'Suresh', 'Rajesh', 'Prakash', 'Mahesh', 'Ganesh', 'Hari', 'Shankar', 'Murali',
]
const FEMALE = [
  'Kamakshi', 'Lakshmi', 'Meenakshi', 'Saraswathi', 'Janaki', 'Rukmini', 'Seethalakshmi', 'Vasantha', 'Kamala',
  'Geetha', 'Radha', 'Usha', 'Meena', 'Divya', 'Priya', 'Kavya', 'Aditi', 'Sushila', 'Padmavathi', 'Annapoorna',
  'Bhavani', 'Lalitha', 'Uma', 'Revathi', 'Gayathri', 'Anjali', 'Sneha', 'Deepa',
]
const PLACES = ['Madurai', 'Thanjavur', 'Tirunelveli', 'Coimbatore', 'Rajahmundry', 'Guntur', 'Varanasi', 'Palakkad']

/** A small deterministic random number generator (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function manyFamily() {
  const next = random(1284)
  const pick = <T,>(list: T[]) => list[Math.floor(next() * list.length)]
  const people: SamplePerson[] = []
  const parents: { parents: string[]; children: string[]; kind?: ParentKind }[] = []
  const partnerships: { a: string; b: string; endReason?: PartnershipEnd }[] = []

  const add = (gender: 'male' | 'female', born: number): string => {
    const key = `p${people.length + 1}`
    const living = born > 1935
    people.push({
      key,
      givenName: pick(gender === 'male' ? MALE : FEMALE),
      gender,
      born,
      died: living ? undefined : born + 55 + Math.floor(next() * 35),
      isLiving: living,
      nativePlace: next() < 0.4 ? pick(PLACES) : undefined,
    })
    return key
  }

  const marry = (husband: string, wife: string, year: number) => {
    partnerships.push({ a: husband, b: wife, endReason: year < 1940 ? 'death' : undefined })
    return [husband, wife] as const
  }

  // Four founding couples, then each couple's children marry in, a generation at a time.
  let couples = Array.from({ length: 4 }, () => marry(add('male', 1880), add('female', 1885), 1880))
  let year = 1910
  while (people.length < MANY_PEOPLE && couples.length) {
    const nextCouples: (readonly [string, string])[] = []
    for (const [father, mother] of couples) {
      const children: string[] = []
      const count = 2 + Math.floor(next() * 4)
      for (let i = 0; i < count && people.length < MANY_PEOPLE; i++) {
        const gender = next() < 0.5 ? 'male' : 'female'
        const child = add(gender, year + i * 2)
        children.push(child)
        if (people.length < MANY_PEOPLE && next() < 0.8) {
          const spouse = add(gender === 'male' ? 'female' : 'male', year + i * 2 + (gender === 'male' ? 4 : -4))
          nextCouples.push(gender === 'male' ? marry(child, spouse, year) : marry(spouse, child, year))
        }
      }
      parents.push({ parents: [father, mother], children })
    }
    couples = nextCouples
    year += 28
  }
  return { people, parents, partnerships }
}
