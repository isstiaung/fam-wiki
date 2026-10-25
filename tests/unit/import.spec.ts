import { describe, expect, it } from 'vitest'

import { planImport } from '@/lib/import/plan'
import { t } from './translator'

const PEOPLE = `key,given_name,family_name,nicknames,gender,birth_date,birth_order,death_date,is_living,father_key,mother_key,parent_kind,native_place
thatha,Venkatesan,,Thatha,M,1928,,c. 2005,,,,,Madurai
paati,Kamakshi,,Paati;Amma,F,1932,,,,,,,
kumar,Kumar,,,M,1958,2,,,thatha,paati,,
ravi,Ravi,,,m,1955,1,,yes,thatha,paati,,
`
const PARTNERS = `person_key,partner_key,order,start_date,end_date,end_reason
thatha,paati,1,1950,,death
`

describe('planImport', () => {
  it('reads people, parents and partnerships', () => {
    const plan = planImport(PEOPLE, t, PARTNERS)
    expect(plan.errors).toEqual([])
    expect(plan.people).toHaveLength(4)
    expect(plan.parentLinks).toHaveLength(4)
    expect(plan.partnerships).toEqual([
      expect.objectContaining({ aKey: 'thatha', bKey: 'paati', order: 1, endReason: 'death' }),
    ])
    const thatha = plan.people.find((p) => p.key === 'thatha')!
    expect(thatha).toMatchObject({
      nicknames: ['Thatha'],
      gender: 'male',
      isLiving: false, // has a death date
      death: { value: '2005', circa: true },
      nativePlace: 'Madurai',
    })
    expect(plan.people.find((p) => p.key === 'paati')).toMatchObject({ nicknames: ['Paati', 'Amma'], isLiving: true })
    expect(plan.people.find((p) => p.key === 'ravi')).toMatchObject({ birthOrder: 1, gender: 'male' })
  })

  it('reports problems by row', () => {
    const plan = planImport(
      `key,given_name,gender,birth_date,father_key
a,Anu,X,1960,
a,Again,F,,
b,Bala,M,last year,ghost
c,,F,,c
`,
      t,
      `person_key,partner_key,end_reason
a,nobody,
a,b,eloped
`,
    )
    expect(plan.errors).toEqual(
      expect.arrayContaining([
        'People row 2: gender must be M, F or empty.',
        'People row 3: duplicate key “a”.',
        expect.stringContaining('People row 4: “last year” isn’t a date'),
        'People row 4: parent key “ghost” isn’t in the sheet.',
        'People row 5: missing given_name.',
        'People row 5: someone can’t be their own parent.',
        'Partnerships row 2: partner_key “nobody” isn’t in the People sheet.',
        'Partnerships row 3: end_reason must be death, divorce, separation or empty.',
      ]),
    )
  })

  it('catches mistakes that would only fail half-way through importing', () => {
    const plan = planImport(
      `key,given_name,father_key,mother_key
x,Ex,,
y,Why,x,x
z,Zed,,
`,
      t,
      `person_key,partner_key
x,z
z,x
`,
    )
    expect(plan.errors).toEqual(
      expect.arrayContaining([
        'People row 3: father_key and mother_key are the same person.',
        'Partnerships row 3: z and x are already partners in this sheet.',
      ]),
    )
  })

  it('catches an email or a marriage order the wiki would refuse when writing', () => {
    const plan = planImport(
      `key,given_name,email
a,Anu,anu@example.com
b,Bala,bala at example.com
c,Chitra,chitra@example
`,
      t,
      `person_key,partner_key,order
a,b,0
a,c,first
b,c,2
`,
    )
    expect(plan.errors).toEqual([
      'People row 3: “bala at example.com” isn’t an email address.',
      'People row 4: “chitra@example” isn’t an email address.',
      'Partnerships row 2: order must be 1, 2, 3… or empty.',
      'Partnerships row 3: order must be 1, 2, 3… or empty.',
    ])
    expect(plan.people[0].email).toBe('anu@example.com')
    expect(plan.partnerships.map((m) => m.order)).toEqual([undefined, undefined, 2])
  })

  it('refuses ancestry loops but allows other loops in the graph', () => {
    const loop = planImport(`key,given_name,father_key
a,A,c
b,B,a
c,C,b
`, t)
    expect(loop.errors).toEqual(expect.arrayContaining([expect.stringContaining('would be their own ancestor')]))

    // p1 and p2 are partners, and each has a route up to top.
    const twoRoutes = planImport(
      `key,given_name,gender,father_key,mother_key
top,Top,M,,
a1,A1,M,top,
b1,B1,F,top,
p1,P1,M,a1,
p2,P2,F,,b1
`,
      t,
      `person_key,partner_key
p1,p2
`,
    )
    expect(twoRoutes.errors).toEqual([])
    expect(twoRoutes.parentLinks).toHaveLength(4)
    expect(twoRoutes.partnerships).toHaveLength(1)
  })

  it('assumes the very old have died unless told otherwise', () => {
    const plan = planImport(`key,given_name,gender,birth_date,is_living
gg,Great-grandpa,male,1890,
kept,Centenarian,female,1890,yes
gran,Gran,female,1950,
`, t)
    expect(plan.errors).toEqual([])
    const living = Object.fromEntries(plan.people.map((p) => [p.key, p.isLiving]))
    expect(living).toEqual({ gg: false, kept: true, gran: true })
    expect(plan.warnings.join(' ')).toContain('Great-grandpa would be over 105')
  })

  it('warns about columns it ignores', () => {
    const plan = planImport(`key,given_name,notes\na,Anu,likes music\n`, t)
    expect(plan.errors).toEqual([])
    expect(plan.warnings).toEqual(['People: ignoring unknown columns notes.'])
  })
})

describe('the downloadable templates', () => {
  it('import cleanly', async () => {
    const { readFileSync } = await import('node:fs')
    const read = (name: string) => readFileSync(new URL(`../../public/templates/${name}`, import.meta.url), 'utf8')
    const plan = planImport(read('people.csv'), t, read('partnerships.csv'))
    expect(plan.errors).toEqual([])
    expect(plan.warnings).toEqual([])
    expect(plan.people.map((p) => p.key)).toEqual(['thatha', 'paati', 'ravi'])
  })
})
