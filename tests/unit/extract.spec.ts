import { describe, expect, it, vi } from 'vitest'

import { canExtract, extractFile } from '@/lib/extract'

function fakeClient(response: object) {
  const parse = vi.fn().mockResolvedValue(response)
  return { client: { beta: { messages: { parse } } } as never, parse }
}

const result = { extracted_text: 'குடும்ப அட்டை 1972', language: 'Tamil', description: 'A ration card.' }

describe('extractFile', () => {
  it('sends an image with structured output and server-side fallbacks', async () => {
    const { client, parse } = fakeClient({ stop_reason: 'end_turn', parsed_output: result })
    const out = await extractFile(client, { data: Buffer.from('png-bytes'), mimeType: 'image/png' })

    expect(out).toEqual(result)
    const request = parse.mock.calls[0][0]
    expect(request).toMatchObject({
      model: 'claude-opus-5-5',
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
    })
    expect(request.output_config.format).toBeDefined()
    expect(request.messages[0].content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: Buffer.from('png-bytes').toString('base64') },
    })
  })

  it('sends PDFs as documents', async () => {
    const { client, parse } = fakeClient({ stop_reason: 'end_turn', parsed_output: result })
    await extractFile(client, { data: Buffer.from('%PDF'), mimeType: 'application/pdf' })
    expect(parse.mock.calls[0][0].messages[0].content[0]).toMatchObject({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf' },
    })
  })

  it('returns nothing when every model declined', async () => {
    const { client } = fakeClient({ stop_reason: 'refusal', parsed_output: null })
    expect(await extractFile(client, { data: Buffer.from('x'), mimeType: 'image/jpeg' })).toBeNull()
  })
})

describe('canExtract', () => {
  it('takes supported images and PDFs within the API limits', () => {
    expect(canExtract('image/jpeg', 1_000_000)).toBe(true)
    expect(canExtract('application/pdf', 10_000_000)).toBe(true)
    expect(canExtract('image/jpeg', 6 * 1024 * 1024)).toBe(false)
    expect(canExtract('image/heic', 1_000)).toBe(false)
    expect(canExtract('audio/ogg', 1_000)).toBe(false)
    expect(canExtract(undefined, 1_000)).toBe(false)
  })
})
