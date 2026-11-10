import type { BetaClient } from '@/lib/extract'
import type { Proposal } from './schema'

/**
 * A stand-in for Claude in development and e2e tests: with
 * TELL_WIKI_FIXTURE=1 (and never in production, see tellFixtureMode) the
 * server answers every submission with this sample proposal about the dev
 * seed family, so the review → apply → undo flow runs without an API key.
 * Names are looked up in the family list the request carries.
 */

/** A message from Paati that the sample answer pretends to have read. */
export const FIXTURE_TEXT = `Mani en kadaisi paiyan, 1965-la Madurai-la porandhan. 1990-la Trichy Selvi-ya kalyanam pannan, avanga ponnu Nila 1994-la porandha. Unga thatha 1929-la porandhar, 1928 illa. Thatha nakshatram Rohini. Mani chinna vayasula kovil kolathula vizhundhutan, Thatha thaan kapathinar.`

export function fixtureProposal(idOf: (name: string) => number | null): Proposal {
  const mani = idOf('Mani')
  const thatha = idOf('Venkatesan')
  const paati = idOf('Kamakshi')
  const quote = (from: string) => FIXTURE_TEXT.slice(FIXTURE_TEXT.indexOf(from)).split('.')[0] + '.'
  return {
    summary: 'A WhatsApp message from Paati about Mani’s family, Thatha’s birth year and a childhood memory. (Sample answer: TELL_WIKI_FIXTURE is on.)',
    people: [
      {
        ref: 'p1',
        existingId: mani,
        matchConfidence: 'high',
        matchReason: 'Paati calls Mani her youngest son; the family list has Mani as a son of Venkatesan and Kamakshi.',
        givenName: 'Mani',
        familyName: null,
        gender: 'male',
        quote: quote('Mani en'),
        uncertain: null,
      },
      {
        ref: 'p2',
        existingId: null,
        matchConfidence: null,
        matchReason: 'Nobody called Selvi is in the family list.',
        givenName: 'Selvi',
        familyName: null,
        gender: 'female',
        quote: quote('1990-la'),
        uncertain: null,
      },
      {
        ref: 'p3',
        existingId: null,
        matchConfidence: null,
        matchReason: null,
        givenName: 'Nila',
        familyName: null,
        gender: 'female',
        quote: quote('1990-la'),
        uncertain: null,
      },
      {
        ref: 'p4',
        existingId: thatha,
        matchConfidence: 'high',
        matchReason: '“Unga thatha” from Paati is her husband Venkatesan, called Thatha.',
        givenName: 'Venkatesan',
        familyName: null,
        gender: 'male',
        quote: quote('Unga thatha'),
        uncertain: null,
      },
      {
        ref: 'p5',
        existingId: paati,
        matchConfidence: 'medium',
        matchReason: 'The writer calls Mani her son and Thatha “your thatha”: Kamakshi (Paati).',
        givenName: 'Kamakshi',
        familyName: null,
        gender: 'female',
        quote: quote('Mani en'),
        uncertain: null,
      },
    ],
    facts: [
      { person: 'p1', field: 'birth', value: '1965', quote: quote('Mani en'), uncertain: null },
      { person: 'p1', field: 'nativePlace', value: 'Madurai', quote: quote('Mani en'), uncertain: 'Born in Madurai; native place is inferred from that.' },
      { person: 'p2', field: 'nativePlace', value: 'Trichy', quote: quote('1990-la'), uncertain: null },
      { person: 'p3', field: 'birth', value: '1994', quote: quote('1990-la'), uncertain: null },
      { person: 'p4', field: 'birth', value: '1929', quote: quote('Unga thatha'), uncertain: 'The family list says 1928; Paati corrects it.' },
      { person: 'p4', field: 'nakshatram', value: 'Rohini', quote: quote('Thatha nakshatram'), uncertain: null },
    ],
    parentLinks: [
      { parent: 'p1', child: 'p3', kind: 'biological', quote: quote('1990-la'), uncertain: null },
      { parent: 'p2', child: 'p3', kind: 'biological', quote: quote('1990-la'), uncertain: null },
    ],
    partnerships: [
      { a: 'p1', b: 'p2', order: 1, start: '1990', end: null, endReason: null, quote: quote('1990-la'), uncertain: null },
    ],
    stories: [
      {
        about: ['p1', 'p4'],
        toldBy: 'p5',
        use: 'memory',
        title: 'Mani and the temple tank',
        text: 'Mani chinna vayasula kovil kolathula vizhundhutan, Thatha thaan kapathinar.',
        occurredOn: 'c. 1970',
        quote: quote('Mani chinna'),
        uncertain: 'The year is a guess from “chinna vayasula” (when he was small).',
      },
    ],
  }
}

/** A fake Anthropic client that answers with the sample proposal. */
export function fixtureClient(): BetaClient {
  const stream = (params: { messages: { content: { type: string; text?: string }[] }[] }) => {
    const roster = params.messages[0].content.find((c) => c.type === 'text')?.text ?? ''
    const ids = new Map<string, number>()
    for (const match of roster.matchAll(/^#(\d+) (.+?) —/gm)) ids.set(match[2], Number(match[1]))
    const parsed_output = fixtureProposal((name) => ids.get(name) ?? null)
    return { finalMessage: async () => ({ stop_reason: 'end_turn', parsed_output, content: [] as unknown[] }) }
  }
  return { beta: { messages: { stream } } } as unknown as BetaClient
}
