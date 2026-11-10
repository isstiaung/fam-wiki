import { describe, expect, it, vi } from 'vitest'

import { FIXTURE_TEXT, fixtureClient, fixtureProposal } from '@/lib/tell/fixture'
import {
  familyRoster,
  kinshipVocabulary,
  Proposal,
  readTelling,
  type Proposal as ProposalType,
} from '@/lib/tell/proposal'
import {
  appendParagraphs,
  factStatus,
  initialDecisions,
  planTelling,
  type Decisions,
  type FamilySnapshot,
} from '@/lib/tell/review'
import { t } from './translator'

// Venkatesan and Kamakshi with sons Mani and Ravi, as the family list has them.
const person = (
  id: number,
  displayName: string,
  more: Partial<FamilySnapshot['people'][number]> = {},
): FamilySnapshot['people'][number] => ({
  id,
  displayName,
  givenName: displayName,
  nicknames: [],
  gender: 'male',
  birth: null,
  death: null,
  isLiving: true,
  ...more,
})
const FAMILY: FamilySnapshot = {
  people: [
    person(1, 'Venkatesan', { nicknames: ['Thatha'], birth: { value: '1928', precision: 'year' }, isLiving: false }),
    person(2, 'Kamakshi', { gender: 'female', nicknames: ['Paati'] }),
    person(3, 'Mani'),
    person(4, 'Ravi', { birth: { value: '1955', precision: 'year' } }),
  ],
  parentLinks: [
    { parentId: 1, childId: 3, kind: 'biological' },
    { parentId: 2, childId: 3, kind: 'biological' },
    { parentId: 1, childId: 4, kind: 'biological' },
    { parentId: 2, childId: 4, kind: 'biological' },
  ],
  partnerships: [{ aId: 1, bId: 2, endReason: 'death' }],
  articles: [],
}
const ids: Record<string, number> = { Mani: 3, Venkatesan: 1, Kamakshi: 2 }
const proposal = () => fixtureProposal((name) => ids[name] ?? null)

/** A fake Anthropic client whose stream ends with `message`. */
function fakeClient(message: object) {
  const stream = vi.fn().mockReturnValue({ finalMessage: async () => message })
  return { client: { beta: { messages: { stream } } } as never, stream }
}

const INPUT = { text: FIXTURE_TEXT, about: [{ id: 3, name: 'Mani' }], toldBy: { id: 2, name: 'Kamakshi' } }

describe('readTelling', () => {
  it('streams one request with the family, the kinship words and the source', async () => {
    const { client, stream } = fakeClient({ stop_reason: 'end_turn', parsed_output: proposal() })
    const result = await readTelling(client, INPUT, FAMILY, kinshipVocabulary())

    expect(result.proposal?.people).toHaveLength(5)
    const request = stream.mock.calls[0][0]
    expect(request).toMatchObject({
      model: 'claude-opus-5-5',
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'high' },
    })
    expect(request.output_config.format).toBeDefined()
    expect(request.system[0].text).toContain('Periyappa (பெரியப்பா) [ta]: F.eB, M.eZ.H')
    expect(request.system[0].text).toContain("Don't invent names, dates, places or relationships")
    const [roster, input] = request.messages[0].content
    expect(roster.text).toContain('#3 Mani — male')
    expect(roster.text).toContain('parents #1 Venkatesan, #2 Kamakshi')
    expect(roster.cache_control).toEqual({ type: 'ephemeral' })
    expect(input.text).toContain('These are the words of #2 Kamakshi')
    expect(input.text).toContain(FIXTURE_TEXT)
  })

  it('sends a scanned document before the instructions', async () => {
    const { client, stream } = fakeClient({ stop_reason: 'end_turn', parsed_output: proposal() })
    await readTelling(client, { text: '', about: [], file: { data: Buffer.from('%PDF'), mimeType: 'application/pdf' } }, FAMILY, '')
    const content = stream.mock.calls[0][0].messages[0].content
    expect(content[1]).toMatchObject({ type: 'document', source: { media_type: 'application/pdf' } })
    expect(content[2].text).toContain('The source is the attached file.')
  })

  it('says why there is no proposal', async () => {
    const refused = fakeClient({ stop_reason: 'refusal', parsed_output: null })
    expect(await readTelling(refused.client, INPUT, FAMILY, '')).toEqual({ problem: 'refused' })
    const cut = fakeClient({ stop_reason: 'max_tokens', parsed_output: null })
    expect(await readTelling(cut.client, INPUT, FAMILY, '')).toEqual({ problem: 'tooLong' })
    const junk = fakeClient({ stop_reason: 'end_turn', parsed_output: { people: 'nope' } })
    expect(await readTelling(junk.client, INPUT, FAMILY, '')).toEqual({ problem: 'unreadable' })
  })

  it('has a dev fixture client that finds the seed people by name', async () => {
    const result = await readTelling(fixtureClient(), INPUT, FAMILY, '')
    expect(Proposal.parse(result.proposal)).toBeTruthy()
    expect(result.proposal!.people.find((p) => p.givenName === 'Mani')?.existingId).toBe(3)
    expect(result.proposal!.people.find((p) => p.givenName === 'Selvi')?.existingId).toBeNull()
  })
})

describe('familyRoster', () => {
  it('labels hidden relationships for admins', () => {
    const roster = familyRoster({
      ...FAMILY,
      people: [...FAMILY.people, person(5, 'Selvi', { gender: 'female' })],
      parentLinks: [{ parentId: 1, childId: 3, kind: 'adoptive' }],
      partnerships: [{ aId: 3, bId: 5, endReason: 'divorce' }],
    })
    expect(roster).toContain('#1 Venkatesan — male · called Thatha · born 1928 · not living')
    expect(roster).toContain('parents #1 Venkatesan (adoptive)')
    expect(roster).toContain('partners #5 Selvi (divorce)')
  })
})

describe('factStatus', () => {
  const thatha = FAMILY.people[0]
  it('flags facts that contradict the tree', () => {
    expect(factStatus('birth', '1929', thatha)).toEqual({ status: 'conflict', current: '1928' })
    expect(factStatus('birth', '1928', thatha).status).toBe('same')
    expect(factStatus('birth', '1928-03-04', thatha).status).toBe('refine')
    expect(factStatus('birth', 'c. 1940', FAMILY.people[2]).status).toBe('fill')
    expect(factStatus('nickname', 'thatha', thatha).status).toBe('same')
    expect(factStatus('isLiving', 'no', FAMILY.people[2]).status).toBe('fill')
    expect(factStatus('isLiving', 'yes', thatha).status).toBe('conflict')
    expect(factStatus('nakshatram', 'Uttara Ashadha', thatha).status).toBe('fill')
    expect(factStatus('nakshatram', 'Thiruvathirai', thatha).status).toBe('invalid')
    expect(factStatus('birth', 'last year', undefined).status).toBe('invalid')
  })
})

describe('initialDecisions', () => {
  it('ticks what is plainly stated and new, and leaves the rest for a deliberate click', () => {
    const d = initialDecisions(proposal(), FAMILY)
    expect(d.people.map((p) => [p.existingId, p.include])).toEqual([
      [3, true],
      [null, true],
      [null, true],
      [1, true],
      [2, true],
    ])
    // birth 1965 (fills a gap), Madurai (uncertain), Trichy, 1994, 1929 (conflict), Rohini
    expect(d.facts.map((f) => f.include)).toEqual([true, false, true, true, false, true])
    expect(d.stories[0].include).toBe(false) // uncertain date
    expect(d.attachSource).toBe(false)
  })

  it('does not preselect a low-confidence match, or a relationship the tree has', () => {
    const p = proposal()
    p.people[0].matchConfidence = 'low'
    p.parentLinks.push({ parent: 'p4', child: 'p1', kind: 'biological', quote: 'x', uncertain: null })
    const d = initialDecisions(p, FAMILY)
    expect(d.people[0]).toMatchObject({ existingId: 3, include: false })
    expect(d.parentLinks[2].include).toBe(false)
  })

  it('drops a match to someone who is not in the tree', () => {
    const p = proposal()
    p.people[0].existingId = 999
    expect(initialDecisions(p, FAMILY).people[0].existingId).toBeNull()
  })
})

describe('planTelling', () => {
  const plan = (p: ProposalType, edit: (d: Decisions) => void = () => {}, family = FAMILY) => {
    const d = initialDecisions(p, family)
    edit(d)
    return planTelling(p, d, family, t)
  }

  it('turns the ticked items into an import plan plus updates', () => {
    const result = plan(proposal())
    expect(result.errors).toEqual([])
    expect(result.import.people).toEqual([
      expect.objectContaining({ key: 'new:p2', givenName: 'Selvi', gender: 'female', nativePlace: 'Trichy', isLiving: true }),
      expect.objectContaining({ key: 'new:p3', givenName: 'Nila', birth: { value: '1994', precision: 'year', circa: false } }),
    ])
    expect(result.existing).toEqual(new Map([['#3', 3], ['#1', 1], ['#2', 2]]))
    expect(result.import.parentLinks).toEqual([
      { parentKey: '#3', childKey: 'new:p3', kind: 'biological' },
      { parentKey: 'new:p2', childKey: 'new:p3', kind: 'biological' },
    ])
    expect(result.import.partnerships).toEqual([
      expect.objectContaining({ aKey: '#3', bKey: 'new:p2', order: 1, start: { value: '1990', precision: 'year', circa: false } }),
    ])
    expect(result.updates).toEqual([
      expect.objectContaining({ personId: 3, data: { birth: { value: '1965', precision: 'year', circa: false } } }),
      expect.objectContaining({ personId: 1, data: { nakshatram: 'rohini' } }),
    ])
    expect(result.entries).toEqual([]) // the story was unticked
    expect(result.records).toBe(7)
  })

  it('applies a conflicting fact only when ticked, with a warning', () => {
    const result = plan(proposal(), (d) => {
      d.facts[4].include = true
    })
    expect(result.updates.find((u) => u.personId === 1)?.data).toMatchObject({ birth: { value: '1929' } })
    expect(result.warnings).toContain('Venkatesan: replaces birth date “1928” with “1929”.')
  })

  it('creates someone new instead when the match is turned off', () => {
    const result = plan(proposal(), (d) => {
      d.people[0].existingId = null
    })
    expect(result.import.people.map((p) => p.givenName)).toContain('Mani')
    expect(result.import.parentLinks[0].parentKey).toBe('new:p1')
  })

  it('skips items about someone unticked', () => {
    const result = plan(proposal(), (d) => {
      d.people[2].include = false // Nila
    })
    expect(result.import.people.map((p) => p.givenName)).toEqual(['Selvi'])
    expect(result.import.parentLinks).toEqual([])
    expect(result.warnings).toContain('Skipped 3 items about someone who isn’t ticked.')
  })

  it('reports values that the admin typed wrong', () => {
    const result = plan(proposal(), (d) => {
      d.facts[0].value = 'sometime'
      d.people[1].givenName = ' '
    })
    expect(result.errors).toContain('Mani: “sometime” isn’t a valid birth date.')
    expect(result.errors).toContain('Person p2: someone new needs a given name.')
  })

  it('refuses to make anyone their own ancestor', () => {
    const p = proposal()
    p.parentLinks.push({ parent: 'p1', child: 'p4', kind: 'biological', quote: 'x', uncertain: null })
    const result = plan(p)
    expect(result.errors).toContain('This would make Venkatesan their own ancestor.')
  })

  it('refuses a third birth parent and skips links the tree has', () => {
    const p = proposal()
    p.parentLinks.push(
      { parent: 'p2', child: 'p1', kind: 'biological', quote: 'x', uncertain: null }, // Selvi → Mani
      { parent: 'p4', child: 'p1', kind: 'biological', quote: 'x', uncertain: null }, // Venkatesan → Mani (exists)
    )
    const result = plan(p, (d) => {
      d.parentLinks[3].include = true
    })
    expect(result.errors).toContain('Mani would have more than two birth parents.')
    expect(result.warnings).toContain('Venkatesan is already Mani’s parent; skipped.')
  })

  it('refuses two different values for one field', () => {
    const p = proposal()
    p.facts.push({ person: 'p3', field: 'birth', value: '1995', quote: 'x', uncertain: null })
    expect(plan(p).errors).toContain('Nila: two different values for birth date. Untick one.')
  })

  it('makes memories and article paragraphs from stories', () => {
    const p = proposal()
    p.stories.push({
      about: ['p3'],
      toldBy: null,
      use: 'article',
      title: null,
      text: 'Nila studies in Trichy.\n\nShe loves music.',
      occurredOn: null,
      quote: 'x',
      uncertain: null,
    })
    const result = plan(p, (d) => {
      d.stories[0].include = true
    })
    expect(result.entries).toEqual([
      expect.objectContaining({
        subjects: ['#3', '#1'],
        source: '#2',
        title: 'Mani and the temple tank',
        occurredOn: { value: '1970', precision: 'year', circa: true },
      }),
    ])
    expect(result.articles).toEqual([{ person: 'new:p3', paragraphs: ['Nila studies in Trichy.', 'She loves music.'] }])
  })

  it('waits for pending changes to be reviewed first', () => {
    const family = {
      ...FAMILY,
      people: FAMILY.people.map((p) => (p.id === 3 ? { ...p, pending: true } : p)),
    }
    expect(plan(proposal(), () => {}, family).errors).toContain(
      'Mani has a change waiting for review. Publish or reject it first.',
    )
  })

  it('needs something ticked, and not too much at once', () => {
    expect(
      plan(proposal(), (d) => {
        for (const list of [d.people, d.facts, d.parentLinks, d.partnerships, d.stories]) for (const i of list) i.include = false
      }).errors,
    ).toEqual(['Nothing is ticked.'])

    const p = proposal()
    for (let i = 0; i < 70; i++) {
      p.people.push({ ...p.people[1], ref: `x${i}`, givenName: `Extra${i}` })
    }
    expect(plan(p).errors).toContain(
      'That’s 77 changes at once; the wiki can apply up to 60 in one go. Untick some, or tell the wiki in smaller parts.',
    )
  })

  it('rejects decisions that do not line up with the proposal', () => {
    const d = initialDecisions(proposal(), FAMILY)
    d.facts.pop()
    expect(planTelling(proposal(), d, FAMILY, t).errors).toEqual([
      'The review form doesn’t match this proposal any more. Reload the page and try again.',
    ])
  })
})

describe('appendParagraphs', () => {
  it('adds plain paragraphs to an article, or starts one', () => {
    const fresh = appendParagraphs(null, ['One'])
    expect(fresh.root.children).toHaveLength(1)
    const more = appendParagraphs(fresh, ['Two *not bold*'])
    expect(more.root.children).toHaveLength(2)
    expect(JSON.stringify(more)).toContain('"text":"Two *not bold*"')
  })
})
