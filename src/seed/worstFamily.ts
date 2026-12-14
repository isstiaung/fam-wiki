import type { FuzzyDate, ParentKind, PartnershipEnd } from '@/lib/family/types'
import type { SamplePerson } from './sampleFamily'

/**
 * The worst realistic family, for stress-testing the UI (`pnpm seed worst`).
 * Same shape as sampleFamily.ts. Every value is something a family could
 * actually enter: no limits exist on names, places or captions in the schema,
 * so these are long but believable.
 *
 * K. R. Srinivasan (born c. 1889) married three times (two wives died) and
 * had twelve children, one adopted and one a placeholder whose name nobody
 * remembers. His daughter Seethalakshmi married into a Telugu family; their
 * grandson carries his grandfather's whole name, Venkata Satya Sai Lakshmi
 * Narasimha Rao Chilakamarthi, and lives in California. Names are in Latin,
 * Tamil, Telugu and Devanagari script; mononyms and "Jo" are here too.
 */

const LONG_EMAIL = 'venkatasatyasailakshminarasimharao.chilakamarthi@chilakamarthi-family-association.example.com'
const circa = (value: string, precision: FuzzyDate['precision'] = 'year'): FuzzyDate => ({ value, precision, circa: true })

export const worstPeople: SamplePerson[] = [
  {
    key: 'subbaiyar',
    givenName: 'Subbaiyar',
    gender: 'male',
    born: circa('1800', 'decade'),
    died: circa('1871'),
    isLiving: false,
    nativePlace: 'Kallidaikurichi, Tirunelveli District, Madras Presidency',
  },
  {
    key: 'subbaiyarWife',
    givenName: 'Name not known',
    gender: 'female',
    isLiving: false,
    isPlaceholder: true,
  },
  {
    key: 'ramaswamy',
    givenName: 'Ramaswamy',
    familyName: 'Iyer',
    gender: 'male',
    born: '1858',
    died: '1930-01',
    isLiving: false,
    nativePlace: 'Kallidaikurichi, Tirunelveli District, Madras Presidency',
  },
  {
    key: 'krs',
    givenName: 'Srinivasan',
    familyName: 'K. R.',
    displayName: 'K. R. Srinivasan',
    gender: 'male',
    born: circa('1889'),
    died: '1961-03-14',
    isLiving: false,
    nicknames: ['Periya Thatha'],
    nativePlace: 'Kallidaikurichi, Tirunelveli District, Madras Presidency',
    occupation: 'Retired Deputy Collector, Revenue Department, Government of Madras',
    education: 'B.A. (Hons.), Presidency College, Madras, 1909',
    placesLived: [
      { place: 'Kallidaikurichi', years: '1889–1905' },
      { place: 'Madras (Mylapore, Luz Church Road)', years: '1905–1931' },
      { place: 'Tiruchirappalli', years: '1931–1944' },
      { place: 'Madras', years: '1944–1961' },
    ],
  },
  // Three wives.
  { key: 'alamelu', givenName: 'Alamelu', gender: 'female', born: circa('1890', 'decade'), died: '1921', isLiving: false },
  {
    key: 'janaki',
    givenName: 'Janaki',
    familyName: 'Ammal',
    gender: 'female',
    born: '1902',
    died: '1938-11',
    isLiving: false,
    nativePlace: 'Thiruvaiyaru, Thanjavur District',
  },
  { key: 'rukmini', givenName: 'Rukmini', gender: 'female', born: '1915', died: '1999-07-04', isLiving: false },
  // Twelve children.
  { key: 'c1', givenName: 'Ramaswamy', gender: 'male', born: '1907', died: '1984', isLiving: false, birthOrder: 1 },
  { key: 'c2', givenName: 'Kamakshi', gender: 'female', born: '1909', died: '1990', isLiving: false, nicknames: ['Chinna Paapa'] },
  { key: 'c3', givenName: 'கமலா', gender: 'female', born: '1912', died: '2001', isLiving: false },
  { key: 'c4', givenName: 'Name not known', gender: 'unknown', isLiving: false, isPlaceholder: true },
  { key: 'c5', givenName: 'Sundararajan', gender: 'male', born: '1923-08', died: '1999', isLiving: false },
  { key: 'c6', givenName: 'Mani', gender: 'male' },
  { key: 'c7', givenName: 'Seethalakshmi', gender: 'female', born: '1927', died: '2015-12-31', isLiving: false },
  { key: 'c8', givenName: 'Balakrishnan', gender: 'male', born: circa('1930'), died: '2012', isLiving: false },
  { key: 'c9', givenName: 'Jayalakshmi', gender: 'female', born: '1940-01-01', currentLocation: 'Chennai' },
  { key: 'c10', givenName: 'Bala', gender: 'male' },
  { key: 'c11', givenName: 'Ranganathan', gender: 'male', born: circa('1940', 'decade') },
  { key: 'c12', givenName: 'Vaidehi', gender: 'female', born: '1947-08-15', nicknames: ['Vaidu', 'Chellam', 'Kutti'] },
  // Seethalakshmi's Telugu family.
  {
    key: 'cvnr',
    givenName: 'Venkata Narasimha Rao',
    familyName: 'Chilakamarthi',
    gender: 'male',
    born: '1925',
    died: '2009-02',
    isLiving: false,
    nativePlace: 'Rajahmundry (Rajamahendravaram), East Godavari District, Andhra Pradesh',
  },
  {
    key: 'telugu',
    givenName: 'వెంకటేశ్వర్లు',
    gender: 'male',
    born: '1952',
    nicknames: ['Venkateswarlu', 'Babu'],
    nativePlace: 'రాజమహేంద్రవరం',
    currentLocation: 'Hyderabad',
  },
  { key: 'hindi', givenName: 'सुशीला देवी', gender: 'female', born: circa('1955'), nativePlace: 'Varanasi' },
  {
    key: 'vssl',
    givenName: 'Venkata Satya Sai Lakshmi Narasimha Rao',
    familyName: 'Chilakamarthi',
    gender: 'male',
    born: '1979-02-28',
    nicknames: ['Chinna', 'Satya', 'Sai', 'Babji'],
    nativePlace: 'Rajahmundry (Rajamahendravaram), East Godavari District, Andhra Pradesh',
    currentLocation: 'Sunnyvale, California, United States of America',
    occupation: 'Senior Principal Software Development Engineer, Cloud Infrastructure Platform',
    education: 'B.Tech (IIT Madras), M.S. Computer Science (University of Illinois Urbana-Champaign)',
    phone: '+1 (408) 555-0199 ext. 4471',
    email: LONG_EMAIL,
    address: 'Apartment 2207, Tower B, Neelambari Lakeside Residences\nOld Tank Bund Road, Thamaraikulam Village\nBengaluru 560000',
  },
  {
    key: 'johanna',
    givenName: 'Johanna',
    familyName: 'Krishnamurthy-Lindqvist',
    gender: 'female',
    born: '1981',
    currentLocation: 'Sunnyvale, California, United States of America',
  },
  { key: 'jo', givenName: 'Jo', gender: 'unknown', born: '2016-02-29' },
  // Two people called Mani, for the duplicates on What's missing.
  { key: 'mani2', givenName: 'Mani', gender: 'male', born: '1960' },
  // A second-generation remarriage on Jayalakshmi's side.
  { key: 'c9husband', givenName: 'Narayanan', gender: 'male', born: '1935', died: '1970', isLiving: false },
  { key: 'c9husband2', givenName: 'Parthasarathy', gender: 'male', born: '1933', died: '2004', isLiving: false },
]

export const worstParents: { parents: string[]; children: string[]; kind?: ParentKind }[] = [
  { parents: ['subbaiyar', 'subbaiyarWife'], children: ['ramaswamy'] },
  { parents: ['ramaswamy'], children: ['krs'] },
  { parents: ['krs', 'alamelu'], children: ['c1', 'c2', 'c3', 'c4'] },
  { parents: ['krs', 'janaki'], children: ['c5', 'c6', 'c7'] },
  { parents: ['krs', 'janaki'], children: ['c8'], kind: 'adoptive' },
  { parents: ['krs', 'rukmini'], children: ['c9', 'c10', 'c11', 'c12'] },
  { parents: ['cvnr', 'c7'], children: ['telugu'] },
  { parents: ['telugu', 'hindi'], children: ['vssl'] },
  { parents: ['vssl', 'johanna'], children: ['jo'] },
  { parents: ['c9husband2'], children: ['mani2'], kind: 'step' },
]

export const worstPartnerships: { a: string; b: string; endReason?: PartnershipEnd; start?: string }[] = [
  { a: 'subbaiyar', b: 'subbaiyarWife', endReason: 'death' },
  { a: 'krs', b: 'alamelu', endReason: 'death', start: '1905' },
  { a: 'krs', b: 'janaki', endReason: 'death', start: '1922-05' },
  { a: 'krs', b: 'rukmini', endReason: 'death', start: '1939' },
  { a: 'cvnr', b: 'c7', endReason: 'death', start: '1948' },
  { a: 'telugu', b: 'hindi', start: '1976' },
  { a: 'vssl', b: 'johanna', start: '2012-06-16' },
  { a: 'c9', b: 'c9husband', endReason: 'death', start: '1958' },
  { a: 'c9', b: 'c9husband2', start: '1972' },
]

const longUrl =
  'https://archive.example.org/collections/madras-presidency/revenue-department/gazette/1931/volume-xlvii/part-iii/page-1184?highlight=srinivasan&format=scan'

export const worstArticles: { person: string; markdown: string }[] = [
  {
    person: 'krs',
    markdown: `**K. R. Srinivasan** (Kallidaikurichi Ramaswamy Srinivasan), Periya Thatha to everyone, was born around 1889 in Kallidaikurichi and died in Madras on 14 March 1961. He was married three times and had twelve children, among them [[Seethalakshmi]], [[Jayalakshmi]] and [[Vaidehi]].

## Early life in Kallidaikurichi, and the long walk to the school in Ambasamudram that he described to every grandchild

He was the only son of [[Ramaswamy Iyer]]. The family story is that he walked eleven miles each way to school, and the distance grew a little every time it was told.

## Service in the Revenue Department of the Government of Madras

He joined the Revenue Department as a clerk in 1909 and retired as a Deputy Collector. His transfer order is still in the gazette: ${longUrl}

> I have signed more papers than I have eaten meals, and I remember fewer of them.

## Marriages

1. [[Alamelu]], married 1905; she died in 1921.
2. [[Janaki Ammal]], married 1922; she died in 1938.
3. [[Rukmini]], married 1939.

## Children

- With Alamelu: [[Ramaswamy]], [[Kamakshi]], [[கமலா]], and a daughter who died as a baby, whose name nobody remembers.
- With Janaki Ammal: [[Sundararajan]], [[Mani]], [[Seethalakshmi]], and [[Balakrishnan]], whom they adopted.
- With Rukmini: [[Jayalakshmi]], [[Bala]], [[Ranganathan]] and [[Vaidehi]].

## The house on Luz Church Road

${'The house had a thinnai on both sides of the door, a courtyard open to the sky, and a well that never ran dry even in the summer of 1935. '.repeat(6)}

### Who lived there

At one point twenty-three people lived in the house: Periya Thatha, Rukmini Paati, nine of the children, three daughters-in-law, eight grandchildren and a cook called [[Muthuswamy Pillai of Thiruvaiyaru, the cook]] whom nobody has added yet.

## Later years

${'He read the Hindu every morning, cover to cover, and argued with it out loud. '.repeat(10)}`,
  },
  // An article that exists but is empty: someone saved it without writing.
  { person: 'jo', markdown: '' },
]

type WorstEntry = {
  type: 'memory' | 'news'
  title?: string
  body: string
  subjects: string[]
  source?: string
  when?: FuzzyDate
  /** Comments as [author, body]; author is a dev account key. */
  comments?: [AccountKey, string][]
}

export const worstEntries: WorstEntry[] = [
  {
    type: 'memory',
    title:
      'The 1935 summer when the whole family, all twenty-three of us, travelled from Madras to Kallidaikurichi for the kumbhabhishekam',
    body: `${'Periya Thatha booked two full compartments on the Boat Mail and counted heads at every station. '.repeat(5)}\n\nThe gazette notice about his leave is here: ${longUrl}\n\nNobody slept.`,
    subjects: ['krs', 'rukmini', 'c1', 'c2', 'c5', 'c6', 'c7', 'c9', 'c10', 'c11'],
    source: 'c12',
    when: circa('1930', 'decade'),
    comments: [['member', 'Paati told me the train stopped for an hour at Villupuram and Thatha made everyone get down and eat.']],
  },
  {
    type: 'memory',
    body: 'நாங்கள் சின்ன வயதில் தாத்தா வீட்டு திண்ணையில் உட்கார்ந்து கதை கேட்போம். அவர் ஒவ்வொரு கதையையும் வேறு மாதிரி முடிப்பார்.',
    subjects: ['krs', 'c3'],
  },
  {
    type: 'memory',
    title: 'Jo',
    body: 'Jo.',
    subjects: ['jo'],
    when: { value: '2019', precision: 'year' },
    comments: [
      ['admin', `Here is the video: ${longUrl}`],
      ['longEmail', 'Ha!'],
    ],
  },
  {
    type: 'memory',
    title: 'Subbaiyar’s land deed',
    body: 'A deed from the 1850s with Subbaiyar’s thumbprint on it, found in a trunk in 1998.',
    subjects: ['subbaiyar'],
    when: circa('1850', 'decade'),
  },
  {
    type: 'news',
    title:
      'Venkata Satya Sai Lakshmi Narasimha Rao Chilakamarthi and Johanna Krishnamurthy-Lindqvist celebrate their tenth wedding anniversary in Sunnyvale',
    body: 'Photos to follow.',
    subjects: ['vssl', 'johanna'],
  },
]

/** Photos: [width, height] of a generated picture, who's in it, caption, place, date. */
export const worstPhotos: {
  size: [number, number]
  name: string
  subjects: string[]
  caption?: string
  place?: string
  when?: FuzzyDate
  /** Also the profile photo of these people. */
  profileOf?: string[]
}[] = [
  {
    size: [600, 1800],
    name: 'IMG_20190914_183022_HDR_portrait_edited_edited.png',
    subjects: ['vssl'],
    caption: 'At the convocation, IIT Madras, with the gold medal that he still keeps in a drawer in Sunnyvale and shows to every visitor.',
    place: 'Open Air Theatre, Indian Institute of Technology Madras, Guindy, Chennai, Tamil Nadu',
    when: { value: '2001', precision: 'year' },
    profileOf: ['vssl'],
  },
  {
    size: [3000, 400],
    name: 'Kallidaikurichi family group panorama 1935 (scanned, restored).png',
    subjects: ['krs', 'rukmini', 'c1', 'c2', 'c3', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'cvnr'],
    caption: `${'The whole family outside the Luz Church Road house before the trip to Kallidaikurichi, left to right as Vaidehi remembers them. '.repeat(4)}`,
    place: 'Luz Church Road, Mylapore, Madras, Madras Presidency, British India',
    when: circa('1935'),
    profileOf: ['krs'],
  },
  { size: [1200, 900], name: 'untitled.png', subjects: [] },
]

/** How many photos K. R. Srinivasan is tagged in altogether (the scanned archive). */
export const WORST_ARCHIVE_PHOTOS = 1284

export type AccountKey = 'admin' | 'member' | 'longEmail'

/**
 * Same sign-ins as the dev seed, plus a member with a long, unbreakable email
 * and no name, who asks to be linked to someone (a claim in the review queue).
 */
export const worstAccounts: {
  key: AccountKey
  email: string
  password: string
  name?: string
  role: 'admin' | 'member'
  person?: string
  requestedPerson?: string
  kinshipLanguage: 'ta' | 'te' | 'hi' | 'en'
}[] = [
  {
    key: 'admin',
    email: 'admin@family.local',
    password: 'family',
    name: 'Venkata Satya Sai Lakshmi Narasimha Rao Chilakamarthi',
    role: 'admin',
    person: 'vssl',
    kinshipLanguage: 'te',
  },
  { key: 'member', email: 'member@family.local', password: 'member', name: 'Jo', role: 'member', person: 'jo', kinshipLanguage: 'en' },
  { key: 'longEmail', email: LONG_EMAIL, password: 'member', role: 'member', requestedPerson: 'c9', kinshipLanguage: 'ta' },
]

/** Changes waiting in the review queue, from the member with the long email. */
export const worstDrafts = {
  newPeople: [
    'Lakshminarasimhan Venkataraghavan Srinivasaraghavan',
    'Jo',
    'A',
    'శ్రీనివాస',
    'राधा',
    'Kuppuswamy',
    'Name not known',
    'Thirumalai Nambi Venkatachalapathy',
  ],
  /** Edits to people already in the tree: [person key, new occupation]. */
  edits: [
    ['krs', 'Deputy Collector (retired 1944), later Honorary Secretary of the Mylapore Sanskrit Sabha'],
    ['c1', 'Advocate, High Court of Judicature at Madras'],
    ['c5', 'Station Master, Southern Railway (Tiruchirappalli Junction)'],
    ['telugu', 'ఉపాధ్యాయుడు'],
    ['c12', 'Carnatic vocalist'],
  ] as [string, string][],
  /** Memories submitted for review: [title, subject keys]. */
  memories: [
    ['A very long memory title about the time the whole Kallidaikurichi house flooded in the 1943 monsoon', ['krs']],
    ['', ['c6']],
    ['மார்கழி', ['c3']],
  ] as [string, string[]][],
  /** Photos uploaded together, one change set. */
  photoBatch: 24,
}
