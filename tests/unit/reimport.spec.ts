import { describe, expect, it } from 'vitest'

import { snapshotOf } from '@/lib/import/apply'
import { diffImport, type WikiPerson, type WikiState } from '@/lib/import/diff'
import { planImport, type ImportPlan } from '@/lib/import/plan'
import { IMPORT_FIELDS, sheetValues, type Values } from '@/lib/import/values'
import { t } from './translator'

const HEADER = 'key,given_name,gender,birth_date,death_date,is_living,father_key,mother_key,occupation,current_city'
const FAMILY = [
  'thatha,Venkatesan,M,1928,c. 2005,no,,,Teacher,',
  'paati,Kamakshi,F,1932,,yes,,,,Chennai',
  'ravi,Ravi,M,1955,,yes,thatha,paati,Engineer,Bengaluru',
]
const PARTNERS = 'person_key,partner_key,start_date\nthatha,paati,1950\n'

const sheet = (rows: string[], partners = PARTNERS) => {
  const plan = planImport([HEADER, ...rows].join('\n'), t, partners)
  expect(plan.errors).toEqual([])
  return plan
}

const SOURCE = 'Family sheet'

/** The wiki as it is right after importing `plan` from `source`: ids 1, 2, 3… in row order. */
function importedWiki(plan: ImportPlan, source = SOURCE, firstId = 1): WikiState {
  const ids = new Map(plan.people.map((p, i) => [p.key, firstId + i]))
  const fields = plan.fields ?? [...IMPORT_FIELDS]
  return {
    people: plan.people.map(
      (p): WikiPerson => ({
        id: ids.get(p.key)!,
        name: sheetValues(p).displayName as string,
        slug: p.key,
        importSource: source,
        importKey: p.key,
        importedValues: snapshotOf(p, fields),
        values: sheetValues(p),
      }),
    ),
    allIds: [...ids.values()],
    parentLinks: plan.parentLinks.map((l) => ({ parentId: ids.get(l.parentKey)!, childId: ids.get(l.childKey)!, kind: l.kind })),
    partnerships: plan.partnerships.map((m) => ({ aId: ids.get(m.aKey)!, bId: ids.get(m.bKey)!, start: m.start, end: m.end })),
  }
}

/** Someone edited a person in the wiki (an admin, a member's published edit, Tell the wiki…). */
function editInWiki(wiki: WikiState, key: string, values: Values) {
  const person = wiki.people.find((p) => p.importKey === key)!
  person.values = { ...person.values, ...values }
}

describe('diffImport', () => {
  it('adds everyone on a first import', () => {
    const plan = sheet(FAMILY)
    const diff = diffImport(plan, SOURCE, { people: [], allIds: [], parentLinks: [], partnerships: [] }, t)
    expect(diff.create.map((p) => p.key)).toEqual(['thatha', 'paati', 'ravi'])
    expect(diff.parentLinks).toHaveLength(2)
    expect(diff.partnerships).toHaveLength(1)
    expect(diff.update).toEqual([])
    expect(diff.unchanged).toBe(0)
  })

  it('changes nothing when the sheet is imported again as it was', () => {
    const plan = sheet(FAMILY)
    const diff = diffImport(plan, SOURCE, importedWiki(plan), t)
    expect(diff.create).toEqual([])
    expect(diff.update).toEqual([])
    expect(diff.unchanged).toBe(3)
    expect(diff.parentLinks).toEqual([])
    expect(diff.partnerships).toEqual([])
    expect(diff.missing).toEqual([])
    expect(diff.kept).toEqual([])
  })

  it('updates what changed in the sheet, field by field', () => {
    const wiki = importedWiki(sheet(FAMILY))
    const changed = sheet([FAMILY[0].replace('1928', '1927'), FAMILY[1], FAMILY[2].replace('Engineer', 'Architect')])
    const diff = diffImport(changed, SOURCE, wiki, t)
    expect(diff.create).toEqual([])
    expect(diff.unchanged).toBe(1)
    expect(diff.update.map((u) => [u.name, u.changes])).toEqual([
      ['Venkatesan', [{ field: 'birth', wiki: { value: '1928', precision: 'year', circa: false }, sheet: { value: '1927', precision: 'year', circa: false } }]],
      ['Ravi', [{ field: 'occupation', wiki: 'Engineer', sheet: 'Architect' }]],
    ])
    // What the sheet says now is remembered for next time.
    expect(diff.update[0].snapshot.birth).toEqual({ value: '1927', precision: 'year', circa: false })
  })

  it('adds new rows and links them to people already in the wiki', () => {
    const wiki = importedWiki(sheet(FAMILY))
    const diff = diffImport(sheet([...FAMILY, 'meena,Meena,F,1985,,,ravi,,,Pune']), SOURCE, wiki, t)
    expect(diff.create.map((p) => p.key)).toEqual(['meena'])
    expect(diff.parentLinks).toEqual([{ parentKey: 'ravi', childKey: 'meena', kind: 'biological' }])
    expect(diff.unchanged).toBe(3)
  })

  it('keeps edits made in the wiki when the sheet still has the old value', () => {
    const wiki = importedWiki(sheet(FAMILY))
    editInWiki(wiki, 'paati', { currentLocation: 'Madurai' })
    const diff = diffImport(sheet(FAMILY), SOURCE, wiki, t)
    expect(diff.update).toEqual([])
    expect(diff.unchanged).toBe(3)
    expect(diff.kept).toEqual([
      { id: 2, key: 'paati', name: 'Kamakshi', slug: 'paati', fields: [{ field: 'currentLocation', wiki: 'Madurai', sheet: 'Chennai' }] },
    ])
  })

  it('flags a field changed in both the wiki and the sheet as a conflict', () => {
    const wiki = importedWiki(sheet(FAMILY))
    editInWiki(wiki, 'ravi', { occupation: 'Doctor' })
    const diff = diffImport(sheet([FAMILY[0], FAMILY[1], FAMILY[2].replace('Engineer', 'Architect')]), SOURCE, wiki, t)
    expect(diff.update).toHaveLength(1)
    expect(diff.update[0].changes).toEqual([{ field: 'occupation', wiki: 'Doctor', sheet: 'Architect', conflict: true }])
    expect(diff.kept).toEqual([])
  })

  it('treats the wiki and the sheet agreeing on a change as no change', () => {
    const wiki = importedWiki(sheet(FAMILY))
    editInWiki(wiki, 'ravi', { occupation: 'Architect' })
    const diff = diffImport(sheet([FAMILY[0], FAMILY[1], FAMILY[2].replace('Engineer', 'Architect')]), SOURCE, wiki, t)
    expect(diff.unchanged).toBe(3)
    // Only what the sheet said is refreshed, so the next import starts from it.
    expect(diff.update.map((u) => [u.key, u.changes, u.snapshot.occupation])).toEqual([['ravi', [], 'Architect']])
  })

  it('compares only the columns the sheet has', () => {
    const wiki = importedWiki(sheet(FAMILY))
    editInWiki(wiki, 'ravi', { education: 'B.E., Guindy' })
    const diff = diffImport(sheet(FAMILY), SOURCE, wiki, t)
    expect(diff.kept).toEqual([])
    expect(diff.update).toEqual([])
  })

  describe('a column the sheet has lost (removed, or its heading misspelt)', () => {
    /** The same sheet with one heading changed, and so no longer read. */
    const without = (column: string, rows = FAMILY, header = HEADER) => {
      const plan = planImport([header.replace(column, `${column}_x`), ...rows].join('\n'), t, PARTNERS)
      expect(plan.errors).toEqual([])
      return plan
    }

    it('clears nobody’s field, and says which column went', () => {
      const wiki = importedWiki(sheet(FAMILY))
      const plan = without('occupation')
      expect(plan.warnings).toEqual(['People: ignoring unknown columns occupation_x.'])
      const diff = diffImport(plan, SOURCE, wiki, t)
      expect(diff.update).toEqual([])
      expect(diff.unchanged).toBe(3)
      expect(diff.kept).toEqual([])
      expect(diff.warnings).toEqual([
        'People: no occupation column any more (removed, or its heading changed). Nothing is cleared: 2 people keep what the wiki has there.',
      ])
    })

    it('still updates the other columns, and remembers what the lost one last said', () => {
      const wiki = importedWiki(sheet(FAMILY))
      const diff = diffImport(without('occupation', [FAMILY[0], FAMILY[1], FAMILY[2].replace('Bengaluru', 'Mysuru')]), SOURCE, wiki, t)
      expect(diff.update.map((u) => [u.key, u.changes])).toEqual([['ravi', [{ field: 'currentLocation', wiki: 'Bengaluru', sheet: 'Mysuru' }]]])
      expect(diff.update[0].snapshot).toMatchObject({ occupation: 'Engineer', currentLocation: 'Mysuru' })

      // The column comes back, changed: an ordinary update, not a conflict.
      wiki.people[2].importedValues = diff.update[0].snapshot
      wiki.people[2].values = { ...wiki.people[2].values, currentLocation: 'Mysuru' }
      const back = diffImport(sheet([FAMILY[0], FAMILY[1], FAMILY[2].replace('Bengaluru', 'Mysuru').replace('Engineer', 'Architect')]), SOURCE, wiki, t)
      expect(back.update.map((u) => [u.key, u.changes])).toEqual([['ravi', [{ field: 'occupation', wiki: 'Engineer', sheet: 'Architect' }]]])
      expect(back.warnings).toEqual([])
    })

    it('doesn’t bring the dead back to life when is_living or death_date goes', () => {
      // Thatha has a death date and "no"; a great-aunt is "no" with no date known.
      const rows = [...FAMILY, 'athai,Sarada,F,1930,,no,,,,']
      const wiki = importedWiki(sheet(rows))
      for (const column of ['is_living', 'death_date']) {
        const diff = diffImport(without(column, rows), SOURCE, wiki, t)
        expect(diff.update).toEqual([])
        expect(diff.unchanged).toBe(4)
      }
      // With is_living gone, a death date added to the sheet still marks someone as having died.
      const died = diffImport(without('is_living', [FAMILY[0], FAMILY[1].replace('1932,,yes', '1932,2024,yes'), FAMILY[2]]), SOURCE, importedWiki(sheet(FAMILY)), t)
      expect(died.update.map((u) => [u.key, u.changes.map((c) => [c.field, c.sheet])])).toEqual([
        ['paati', [['death', { value: '2024', precision: 'year', circa: false }], ['isLiving', false]]],
      ])
    })

    it('keeps a display name the sheet gave, and still follows a changed name where it gave none', () => {
      const header = `${HEADER},family_name,display_name`
      const rows = [`${FAMILY[0]},Iyer,Thatha`, `${FAMILY[1]},Iyer,`, `${FAMILY[2]},Iyer,`]
      const full = planImport([header, ...rows].join('\n'), t, PARTNERS)
      const wiki = importedWiki(full)
      expect(wiki.people.map((p) => p.values.displayName)).toEqual(['Thatha', 'Kamakshi Iyer', 'Ravi Iyer'])

      const diff = diffImport(without('display_name', rows.map((r) => r.replace('Ravi,', 'Ravishankar,')), header), SOURCE, wiki, t)
      expect(diff.update.map((u) => [u.key, u.changes.map((c) => [c.field, c.sheet])])).toEqual([
        ['ravi', [['givenName', 'Ravishankar'], ['displayName', 'Ravishankar Iyer']]],
      ])
      // The family name's column gone too: names stay whole.
      const noFamily = diffImport(without('family_name', rows, header), SOURCE, wiki, t)
      expect(noFamily.update).toEqual([])
    })

    it('treats a column the sheet never had as empty, so adding it later is an update', () => {
      const small = planImport('key,given_name\nravi,Ravi\n', t)
      const wiki = importedWiki(small)
      expect(wiki.people[0].importedValues).toMatchObject({ occupation: null })
      const diff = diffImport(planImport('key,given_name,occupation\nravi,Ravi,Engineer\n', t), SOURCE, wiki, t)
      expect(diff.update[0].changes).toEqual([{ field: 'occupation', wiki: null, sheet: 'Engineer' }])
    })
  })

  it('lists people and links no longer in the sheet without removing them', () => {
    const wiki = importedWiki(sheet(FAMILY))
    const diff = diffImport(sheet([FAMILY[0], FAMILY[1], 'ravi,Ravi,M,1955,,yes,,,Engineer,Bengaluru'], ''), SOURCE, wiki, t)
    expect(diff.missing).toEqual([])
    expect(diff.missingLinks).toEqual([
      { kind: 'parentLink', a: 'Venkatesan', b: 'Ravi' },
      { kind: 'parentLink', a: 'Kamakshi', b: 'Ravi' },
      { kind: 'partnership', a: 'Venkatesan', b: 'Kamakshi' },
    ])

    const gone = diffImport(sheet([FAMILY[0], FAMILY[1]]), SOURCE, wiki, t)
    expect(gone.missing).toEqual([{ id: 3, key: 'ravi', name: 'Ravi', slug: 'ravi' }])
    expect(gone.create).toEqual([])
  })

  it('keeps two sheets’ keys apart', () => {
    // Another sheet also used "thatha", for a different family's grandfather.
    const other = importedWiki(sheet(['thatha,Subramanian,M,1920,,no,,,,'], ''),'Amma’s side', 100)
    const diff = diffImport(sheet(FAMILY), SOURCE, other, t)
    expect(diff.create.map((p) => p.key)).toEqual(['thatha', 'paati', 'ravi'])
    expect(diff.update).toEqual([])
    expect(diff.missing).toEqual([])

    const both = importedWiki(sheet(FAMILY))
    both.people.push(...other.people)
    const again = diffImport(sheet([FAMILY[0].replace('Teacher', 'Headmaster'), FAMILY[1], FAMILY[2]]), SOURCE, both, t)
    expect(again.update.map((u) => u.id)).toEqual([1])
    expect(again.missing).toEqual([])
  })

  it('skips people with a change waiting for review', () => {
    const wiki = importedWiki(sheet(FAMILY))
    wiki.people[0].blocked = 'pending'
    const diff = diffImport(sheet([FAMILY[0].replace('1928', '1927'), FAMILY[1], FAMILY[2]]), SOURCE, wiki, t)
    expect(diff.update).toEqual([])
    expect(diff.skipped).toEqual([{ id: 1, key: 'thatha', name: 'Venkatesan', slug: 'thatha', reason: 'pending' }])
  })

  it('notes links and partnerships the sheet and the wiki disagree on, and leaves them', () => {
    const wiki = importedWiki(sheet(FAMILY))
    wiki.parentLinks[0].kind = 'adoptive'
    const diff = diffImport(sheet(FAMILY, 'person_key,partner_key,start_date\nthatha,paati,1951\n'), SOURCE, wiki, t)
    expect(diff.parentLinks).toEqual([])
    expect(diff.partnerships).toEqual([])
    expect(diff.notes).toEqual([
      { kind: 'parentLink', a: 'Venkatesan', b: 'Ravi', field: 'kind', wiki: 'adoptive', sheet: 'biological' },
      {
        kind: 'partnership',
        a: 'Venkatesan',
        b: 'Kamakshi',
        field: 'start',
        wiki: { value: '1950', precision: 'year', circa: false },
        sheet: { value: '1951', precision: 'year', circa: false },
      },
    ])
  })

  it('refuses a link that closes a loop through the wiki’s own links', () => {
    const orphan = 'ravi,Ravi,M,1955,,yes,,,Engineer,Bengaluru'
    const wiki = importedWiki(sheet([FAMILY[0], FAMILY[1], orphan]))
    expect(diffImport(sheet(FAMILY), SOURCE, wiki, t).errors).toEqual([])
    // In the wiki, someone added Ravi as Venkatesan's father by mistake.
    wiki.parentLinks.push({ parentId: 3, childId: 1, kind: 'biological' })
    expect(diffImport(sheet(FAMILY), SOURCE, wiki, t).errors).toEqual([
      t('import.loopWithWiki', { parent: 'Venkatesan', child: 'Ravi' }),
    ])
  })
})
