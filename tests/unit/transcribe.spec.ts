import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  MAX_TRANSCRIBE_BYTES,
  WHISPER_MODEL,
  canTranscribe,
  cleanTranscript,
  glossary,
  restWhisper,
  transcribeAudio,
  transcribeMedia,
  whisperRunner,
  type WhisperOutput,
} from '@/lib/transcribe'

const heardTamil: WhisperOutput = {
  text: '  லக்ஷ்மி பாட்டி இன்னைக்கு கோவிலுக்கு போனாங்க  ',
  transcription_info: { language: 'ta', language_probability: 0.91 },
}

function fakeWhisper(output: WhisperOutput = heardTamil) {
  return vi.fn().mockResolvedValue(output)
}

function fakeClaude(response: object) {
  const parse = vi.fn().mockResolvedValue(response)
  return { client: { beta: { messages: { parse } } } as never, parse }
}

const cleaned = (transcript: string, usable = true) => ({
  stop_reason: 'end_turn',
  parsed_output: { usable, transcript },
})

function fakePayload() {
  return {
    update: vi.fn().mockResolvedValue({}),
    find: vi.fn().mockResolvedValue({
      docs: [{ displayName: 'Lakshmi Narayanan', nicknames: [{ name: 'Paati' }], isPlaceholder: false }],
    }),
    findGlobal: vi.fn().mockResolvedValue({ overrides: [] }),
    logger: { info: vi.fn(), error: vi.fn() },
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('canTranscribe', () => {
  it('takes audio and video within the size cap', () => {
    expect(canTranscribe('audio/ogg', 50_000)).toBe(true)
    expect(canTranscribe('audio/mp4', 50_000)).toBe(true)
    expect(canTranscribe('video/mp4', 5_000_000)).toBe(true)
    expect(canTranscribe('audio/ogg', MAX_TRANSCRIBE_BYTES + 1)).toBe(false)
    expect(canTranscribe('image/jpeg', 50_000)).toBe(false)
    expect(canTranscribe('application/pdf', 50_000)).toBe(false)
    expect(canTranscribe(undefined, 50_000)).toBe(false)
    expect(canTranscribe('audio/ogg', 0)).toBe(false)
  })
})

describe('whisperRunner', () => {
  it('is off without a binding or REST credentials', () => {
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', '')
    vi.stubEnv('CLOUDFLARE_AI_API_TOKEN', '')
    expect(whisperRunner()).toBeNull()
  })

  it('uses the REST API when both credentials are set', () => {
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'acct')
    vi.stubEnv('CLOUDFLARE_AI_API_TOKEN', 'token')
    expect(whisperRunner()).toBeTypeOf('function')
  })
})

describe('restWhisper', () => {
  it('posts JSON to the account’s model endpoint and unwraps the result', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true, result: heardTamil, errors: [], messages: [] })),
    )
    const out = await restWhisper('acct', 'token', fetcher)({ audio: 'b64' })

    expect(out).toEqual(heardTamil)
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/acct/ai/run/${WHISPER_MODEL}`)
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ authorization: 'Bearer token', 'content-type': 'application/json' })
    expect(JSON.parse(init.body)).toEqual({ audio: 'b64' })
  })

  it('throws with Cloudflare’s error codes', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: false, errors: [{ code: 3006, message: 'Request is too large' }] }), {
        status: 413,
      }),
    )
    await expect(restWhisper('acct', 'token', fetcher)({ audio: 'b64' })).rejects.toThrow(
      'Workers AI 413: 3006 Request is too large',
    )
  })
})

describe('transcribeAudio', () => {
  it('sends base64 audio, lets Whisper detect the language, and filters silence', async () => {
    const whisper = fakeWhisper()
    const heard = await transcribeAudio(whisper, Buffer.from('OggS-opus-bytes'))

    expect(heard).toEqual({ text: 'லக்ஷ்மி பாட்டி இன்னைக்கு கோவிலுக்கு போனாங்க', language: 'ta' })
    expect(whisper).toHaveBeenCalledWith({
      audio: Buffer.from('OggS-opus-bytes').toString('base64'),
      task: 'transcribe',
      vad_filter: true,
    })
  })

  it('copes with no speech and no language', async () => {
    expect(await transcribeAudio(fakeWhisper({ text: ' ' }), Buffer.from('x'))).toEqual({ text: '', language: null })
  })
})

describe('glossary', () => {
  it('lists names with nicknames, skips placeholders, and adds kinship words', () => {
    const text = glossary(
      [
        { displayName: 'Lakshmi Narayanan', nicknames: [{ name: 'Paati' }, { name: 'Ammu' }] },
        { displayName: 'Ravi', nicknames: [] },
        { displayName: 'Unknown father', isPlaceholder: true },
      ],
      [{ native: 'அம்மம்மா', latin: 'Ammamma' }],
    )
    expect(text).toContain('- Lakshmi Narayanan (also Paati, Ammu)')
    expect(text).toContain('- Ravi\n')
    expect(text).not.toContain('Unknown father')
    expect(text).toContain('பாட்டி (Paati)')
    expect(text).toContain('అమ్మమ్మ (Ammamma)')
    expect(text).toContain('दादी (Dadi)')
    expect(text).toContain('அம்மம்மா (Ammamma)')
    expect(text.match(/அம்மா \(Amma\)/g)).toHaveLength(1)
  })
})

describe('cleanTranscript', () => {
  const heard = { text: 'lakshmi paati innaikku kovilukku ponanga', language: 'ta' }

  it('asks Claude with the language, glossary and raw text, using structured output and fallbacks', async () => {
    const { client, parse } = fakeClaude(cleaned(' Lakshmi Paati innaikku kovilukku ponanga. '))
    const out = await cleanTranscript(client, heard, 'Family members:\n- Lakshmi Narayanan (also Paati)')

    expect(out).toBe('Lakshmi Paati innaikku kovilukku ponanga.')
    const request = parse.mock.calls[0][0]
    expect(request).toMatchObject({
      model: 'claude-opus-5-5',
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
    })
    expect(request.output_config.format).toBeDefined()
    expect(request.system).toContain("Don't translate")
    const content = request.messages[0].content
    expect(content).toContain('Language Whisper detected: Tamil')
    expect(content).toContain('- Lakshmi Narayanan (also Paati)')
    expect(content).toContain(`<transcript>\n${heard.text}\n</transcript>`)
  })

  it('keeps nothing when Claude finds nothing real to tidy', async () => {
    const { client } = fakeClaude(cleaned('', false))
    expect(await cleanTranscript(client, heard, '')).toBeNull()
  })

  it('keeps nothing when every model declined', async () => {
    const { client } = fakeClaude({ stop_reason: 'refusal', parsed_output: null })
    expect(await cleanTranscript(client, heard, '')).toBeNull()
  })

  it("doesn't call Claude for an empty transcript", async () => {
    const { client, parse } = fakeClaude(cleaned('x'))
    expect(await cleanTranscript(client, { text: '', language: null }, '')).toBeNull()
    expect(parse).not.toHaveBeenCalled()
  })
})

describe('transcribeMedia', () => {
  it('stores the raw transcript, then the clean one', async () => {
    const payload = fakePayload()
    const { client, parse } = fakeClaude(cleaned('லக்ஷ்மி பாட்டி இன்னைக்கு கோவிலுக்கு போனாங்க.'))
    await transcribeMedia(payload as never, { id: 7, data: Buffer.from('x') }, { whisper: fakeWhisper(), claude: client })

    expect(payload.update).toHaveBeenCalledTimes(2)
    expect(payload.update.mock.calls[0][0]).toMatchObject({
      collection: 'media',
      id: 7,
      data: { transcript: 'லக்ஷ்மி பாட்டி இன்னைக்கு கோவிலுக்கு போனாங்க' },
    })
    expect(payload.update.mock.calls[0][0].data.processedAt).toBeTypeOf('string')
    expect(payload.update.mock.calls[1][0]).toMatchObject({
      id: 7,
      data: { transcriptClean: 'லக்ஷ்மி பாட்டி இன்னைக்கு கோவிலுக்கு போனாங்க.' },
    })
    expect(parse.mock.calls[0][0].messages[0].content).toContain('Lakshmi Narayanan (also Paati)')
  })

  it('stores only the raw transcript without a Claude key', async () => {
    const payload = fakePayload()
    await transcribeMedia(payload as never, { id: 7, data: Buffer.from('x') }, { whisper: fakeWhisper(), claude: null })
    expect(payload.update).toHaveBeenCalledTimes(1)
    expect(payload.find).not.toHaveBeenCalled()
  })

  it('marks silent notes processed and skips the cleanup', async () => {
    const payload = fakePayload()
    const { client, parse } = fakeClaude(cleaned('x'))
    await transcribeMedia(payload as never, { id: 7, data: Buffer.from('x') }, {
      whisper: fakeWhisper({ text: '' }),
      claude: client,
    })
    expect(payload.update).toHaveBeenCalledTimes(1)
    expect(payload.update.mock.calls[0][0].data.transcript).toBeNull()
    expect(parse).not.toHaveBeenCalled()
  })

  it('leaves the clean version empty when the transcript is unusable', async () => {
    const payload = fakePayload()
    const { client } = fakeClaude(cleaned('', false))
    await transcribeMedia(payload as never, { id: 7, data: Buffer.from('x') }, {
      whisper: fakeWhisper({ text: 'Thanks for watching!' }),
      claude: client,
    })
    expect(payload.update).toHaveBeenCalledTimes(1)
    expect(payload.update.mock.calls[0][0].data.transcript).toBe('Thanks for watching!')
  })
})
