import type { Payload } from 'payload'

import { anthropic, canExtract, type BetaClient } from '@/lib/extract'
import { refId } from '@/lib/family/load'
import { claim } from '@/lib/stateMachine'
import { isAudioOrVideo } from '@/lib/transcribe'
import type { LibTranslator } from '@/lib/translator'
import type { Media, Person } from '@/payload-types'
import { loadSnapshot } from './apply'
import { fixtureClient } from './fixture'
import { kinshipVocabulary, readTelling, tellFixtureMode } from './proposal'
import { TELL } from './status'

/** Claude, or in development with TELL_WIKI_FIXTURE=1 the sample answer. */
export const tellClient = (): BetaClient => (tellFixtureMode() ? fixtureClient() : anthropic())

/** A voice note's best transcript, for reading as text. */
export const transcriptOf = (media: Pick<Media, 'transcript' | 'transcriptClean'>) =>
  (media.transcriptClean || media.transcript || '').trim()

/** The stored bytes of a media file, from R2. */
async function mediaBytes(media: Media): Promise<Buffer | null> {
  const { mediaBucket } = await import('@/payload.config')
  const key = [(media as { _objectKey?: string })._objectKey, media.filename].filter(Boolean).join('/')
  const object = await mediaBucket?.get(key)
  return object ? Buffer.from(await object.arrayBuffer()) : null
}

/**
 * Read a submission with Claude and store the proposal, or why there isn't
 * one. Runs inside the request that asked for it (see docs/spec.md §7):
 * `file` is the just-uploaded scan when there is one, so it isn't fetched
 * back from storage. The submission must already be `reading` (created so,
 * or claimed by readAgain; TELL in ./status.ts). The proposal is stored
 * while it's still `reading`, so nothing can apply it half-written, then it
 * moves to `ready` (or `failed`).
 */
export async function readSubmission(
  payload: Payload,
  id: number,
  t: LibTranslator,
  { client = tellClient(), file }: { client?: BetaClient; file?: { data: Buffer; mimeType: string } | null } = {},
) {
  const submission = await payload.findByID({ collection: 'tell-submissions', id, depth: 1, overrideAccess: true })
  const source = typeof submission.source === 'object' ? submission.source : null
  const fail = async (error: string) => {
    await payload.update({ collection: 'tell-submissions', id, data: { error }, overrideAccess: true })
    await claim(payload, TELL, 'readFailed', { collection: 'tell-submissions', id })
  }

  let text = submission.text ?? ''
  if (source && isAudioOrVideo(source.mimeType)) {
    text = [text, `Voice note transcript:\n${transcriptOf(source)}`].filter(Boolean).join('\n\n')
  } else if (source && !file && canExtract(source.mimeType, source.filesize)) {
    const data = await mediaBytes(source)
    if (!data) return fail(t('tell.read.fileGone'))
    file = { data, mimeType: source.mimeType! }
  }

  const people = (submission.about ?? []).filter((p): p is Person => typeof p === 'object')
  const toldBy = typeof submission.toldBy === 'object' && submission.toldBy ? submission.toldBy : null
  try {
    const [family, kinship] = await Promise.all([
      loadSnapshot(payload),
      payload.findGlobal({ slug: 'kinship-terms', depth: 0, overrideAccess: true }),
    ])
    const result = await readTelling(
      client,
      {
        text,
        file,
        about: people.map((p) => ({ id: p.id, name: p.displayName ?? p.givenName })),
        toldBy: toldBy ? { id: toldBy.id, name: toldBy.displayName ?? toldBy.givenName } : null,
      },
      family,
      kinshipVocabulary(kinship.overrides ?? []),
    )
    if (!result.proposal) return fail(t(`tell.read.${result.problem ?? 'unreadable'}` as const))
    const summary = result.proposal.summary
    await payload.update({
      collection: 'tell-submissions',
      id,
      data: {
        proposal: result.proposal,
        error: null,
        // Claude's summary names the submission in lists better than its first line.
        title: summary.length > 90 ? `${summary.slice(0, 88).trimEnd()}…` : summary,
      },
      overrideAccess: true,
    })
    await claim(payload, TELL, 'proposed', { collection: 'tell-submissions', id })
  } catch (error) {
    payload.logger.error({ err: error, submission: id, about: people.map((p) => refId(p)) }, 'Tell the wiki: reading failed')
    return fail(t('tell.read.failed', { message: error instanceof Error ? error.message.slice(0, 200) : String(error) }))
  }
}
