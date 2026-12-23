'use server'

import { notFound, redirect } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'

import { canExtract } from '@/lib/extract'
import { claim } from '@/lib/stateMachine'
import {
  applyTelling,
  loadSnapshot,
  prepareTelling,
  refuseWhilePending,
  RevertFailed,
  revertTelling,
  undoTelling,
  UndoRefused,
  type Applied,
} from '@/lib/tell/apply'
import { MAX_INPUT_CHARS, Proposal, tellEnabled } from '@/lib/tell/proposal'
import { Decisions, planTelling } from '@/lib/tell/review'
import { isStuck, moveTell, proposalStamp, TELL } from '@/lib/tell/status'
import { readSubmission, transcriptOf } from '@/lib/tell/submit'
import { isAudioOrVideo } from '@/lib/transcribe'
import { mimeTypeOf } from '@/lib/uploadRules'
import { saveUploads } from '@/lib/uploads'
import { requireViewer, type Viewer } from '@/lib/viewer'
import { fail, firstId, ids, publishedPeople, publishedPerson } from '../formInput'

// Admins only: Tell the wiki spends the family's Anthropic credits, sends
// the whole family list (hidden relationships included) to Claude, and
// applies changes live. Every action re-checks.

async function requireAdmin(returnTo: string) {
  const viewer = await requireViewer(returnTo)
  if (viewer.role !== 'admin') notFound()
  return viewer
}

/** Store what was given, have Claude read it, then show the review. */
export async function startTelling(formData: FormData) {
  const viewer = await requireAdmin('/tell')
  const t = await getTranslations('tell.form')
  const tLib = await getTranslations('lib')
  if (!tellEnabled()) fail('/tell', (await getTranslations('tell'))('noKey'))

  // Not trimmed to a limit: refuse long text with a message rather than cut it silently.
  const text = String(formData.get('text') ?? '').trim()
  const upload = formData.get('file')
  const file = upload instanceof File && upload.size > 0 ? upload : null
  const voiceId = firstId(formData, 'voiceNote')
  const about = await publishedPeople(viewer, ids(formData, 'about').slice(0, 20))
  const toldBy = await publishedPerson(viewer, firstId(formData, 'toldBy'))

  if (!text && !file && !voiceId) fail('/tell', t('nothing'))
  if (file && voiceId) fail('/tell', t('oneSource'))
  if (file && !canExtract(mimeTypeOf(file), file.size)) fail('/tell', t('unreadableFile', { file: file.name }))

  let length = text.length
  if (voiceId) {
    const voice = await viewer.payload
      .findByID({ collection: 'media', id: voiceId, depth: 0, overrideAccess: true })
      .catch((): null => null)
    if (!voice || !isAudioOrVideo(voice.mimeType) || !transcriptOf(voice)) fail('/tell', t('noTranscript'))
    length += transcriptOf(voice).length
  }
  if (length > MAX_INPUT_CHARS) fail('/tell', t('tooLong', { count: length, max: MAX_INPUT_CHARS }))

  let source = voiceId ? Number(voiceId) : null
  let bytes: Buffer | null = null
  if (file) {
    try {
      ;[source] = await saveUploads(viewer.payload, viewer.user, [file], tLib)
      bytes = Buffer.from(await file.arrayBuffer())
    } catch {
      fail('/tell', t('uploadFailed'))
    }
  }

  const submission = await viewer.payload.create({
    collection: 'tell-submissions',
    data: {
      status: 'reading',
      title: (text.split('\n')[0] || file?.name || '').slice(0, 120) || undefined,
      text: text || undefined,
      source,
      about: about.map((p) => p.id),
      toldBy: toldBy?.id,
      createdBy: viewer.user.id,
    },
    overrideAccess: true,
  })
  // Read in this request, not in the background: a long read outlasts the
  // 30 seconds Workers allow after a response (see docs/spec.md §7).
  await readSubmission(viewer.payload, submission.id, tLib, {
    file: file && bytes ? { data: bytes, mimeType: mimeTypeOf(file) } : null,
  })
  redirect(`/tell/${submission.id}`)
}

/**
 * Read a submission again: a failed one, one ready for review (a fresh
 * proposal replaces the old; a tab still showing the old one can't apply
 * it, see applyReview), or one whose read stopped part-way. Never while
 * Claude is still reading it in another request (TELL in src/lib/tell/status.ts).
 */
export async function readAgain(formData: FormData) {
  const id = Number(firstId(formData, 'id'))
  const viewer = await requireAdmin(`/tell/${id}`)
  const tLib = await getTranslations('lib')
  const submission = await viewer.payload.findByID({ collection: 'tell-submissions', id, depth: 0, overrideAccess: true })
  if (!tellEnabled()) redirect(`/tell/${id}`)
  if (!(await moveTell(viewer.payload, 'readAgain', submission, { error: null }))) fail(`/tell/${id}`, tLib('tell.busy'))
  await readSubmission(viewer.payload, id, tLib)
  redirect(`/tell/${id}`)
}

export interface ApplyState {
  errors: string[]
  warnings: string[]
}

/**
 * Check the admin's ticks against the tree and apply them, live, as one
 * change set. The form sends back the stamp of the proposal it showed: ticks
 * made against a proposal that has since been read again are refused. The
 * apply claims the submission first (ready → applying, so a double click or
 * a second tab can't apply it twice) and stores what it's about to do, so
 * an apply that dies part-way can be put back (recoverApply). Once written,
 * it's never offered for applying again: if recording `applied` fails, it
 * stays `applying` and the page offers to put it back.
 */
export async function applyReview(_prev: ApplyState, formData: FormData): Promise<ApplyState> {
  const id = Number(firstId(formData, 'id'))
  const viewer = await requireAdmin(`/tell/${id}`)
  const tLib = await getTranslations('lib')
  const { payload } = viewer
  const submission = await payload.findByID({ collection: 'tell-submissions', id, depth: 0, overrideAccess: true })
  if (submission.status !== 'ready') redirect(`/tell/${id}`)
  const seen = String(formData.get('proposal') ?? '')
  if (seen !== proposalStamp(submission.proposal)) return { errors: [tLib('tell.readAgainSince')], warnings: [] }

  const proposal = Proposal.safeParse(submission.proposal)
  let raw: unknown = null
  try {
    raw = JSON.parse(String(formData.get('decisions') ?? ''))
  } catch {
    // Reported below as a mismatch.
  }
  const decisions = Decisions.safeParse(raw)
  if (!proposal.success || !decisions.success) return { errors: [tLib('tell.wrongShape')], warnings: [] }

  const plan = planTelling(proposal.data, decisions.data, await loadSnapshot(payload), tLib)
  if (plan.errors.length) return { errors: plan.errors, warnings: plan.warnings }
  const prepared = await prepareTelling(payload, plan, tLib)
  // The proposal can only change while `reading`, which can't be claimed from `applying`: checked again below.
  if (!(await moveTell(payload, 'apply', submission, { changeSet: prepared.changeSet, error: null }))) redirect(`/tell/${id}`)
  try {
    await payload.update({ collection: 'tell-submissions', id, data: { applied: prepared as never }, overrideAccess: true })
    const current = await payload.findByID({ collection: 'tell-submissions', id, depth: 0, overrideAccess: true })
    if (proposalStamp(current.proposal) !== seen) throw new Error(tLib('tell.readAgainSince'))
  } catch (e) {
    await claim(payload, TELL, 'applyFailed', { collection: 'tell-submissions', id })
    return { errors: [e instanceof Error ? e.message : String(e)], warnings: [] }
  }

  try {
    await applyTelling(payload, plan, viewer.user, tLib, {
      source: typeof submission.source === 'number' ? submission.source : null,
      prepared,
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    if (e instanceof RevertFailed) {
      // Part of it may be live: stay `applying`, with the error, so the page offers to put it back.
      await payload.update({ collection: 'tell-submissions', id, data: { error: message }, overrideAccess: true }).catch(() => {})
      redirect(`/tell/${id}`)
    }
    // applyTelling has already taken back what it wrote; let the admin try again.
    await claim(payload, TELL, 'applyFailed', { collection: 'tell-submissions', id })
    return { errors: [message], warnings: plan.warnings }
  }
  await markApplied(payload, id)
  redirect(`/tell/${id}`)
}

/** Record that the apply went through, trying a few times: D1 can flake, and going back to `ready` would let it be applied twice. */
async function markApplied(payload: Viewer['payload'], id: number) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (await claim(payload, TELL, 'applied', { collection: 'tell-submissions', id })) return
    } catch (e) {
      payload.logger.error({ err: e, submission: id }, 'Tell the wiki: could not record the apply')
    }
  }
  // Left `applying`: once quiet, the page offers to put back what it wrote.
}

/**
 * An apply that stopped part-way (its request died, or its own rollback
 * failed): put back what it wrote, from the record it stored when it
 * started, and offer the review again (TELL `recover`).
 */
export async function recoverApply(formData: FormData) {
  const id = Number(firstId(formData, 'id'))
  const viewer = await requireAdmin(`/tell/${id}`)
  const tLib = await getTranslations('lib')
  const submission = await viewer.payload.findByID({ collection: 'tell-submissions', id, depth: 0, overrideAccess: true })
  if (submission.status !== 'applying' || !isStuck(submission)) fail(`/tell/${id}`, tLib('tell.busy'))
  let error: string | undefined
  try {
    const applied = submission.applied as unknown as Applied | null
    if (applied?.changeSet) {
      // Putting a field back publishes the record: never over a draft waiting for review.
      await refuseWhilePending(viewer.payload, applied, tLib)
      await revertTelling(viewer.payload, applied, tLib)
    }
    if (!(await moveTell(viewer.payload, 'recover', submission, { error: null, applied: null, changeSet: null }))) error = tLib('tell.busy')
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  if (error) fail(`/tell/${id}`, error)
  redirect(`/tell/${id}`)
}

/**
 * Undo an applied submission, all or nothing; or finish an undo that
 * stopped part-way. Claimed first (applied → undoing), so two tabs can't
 * both run it. Refused before changing anything → back to `applied`.
 */
export async function undoSubmission(formData: FormData) {
  const id = Number(firstId(formData, 'id'))
  const viewer = await requireAdmin(`/tell/${id}`)
  const tLib = await getTranslations('lib')
  const { payload } = viewer
  const submission = await payload.findByID({ collection: 'tell-submissions', id, depth: 0, overrideAccess: true })
  if (!(await moveTell(payload, 'undo', submission, { error: null }))) fail(`/tell/${id}`, tLib('tell.busy'))
  let error: string | undefined
  let warnings: string[] = []
  try {
    ;({ warnings } = await undoTelling(payload, { ...submission, status: 'undoing' }, tLib))
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
    if (e instanceof UndoRefused) await claim(payload, TELL, 'undoRefused', { collection: 'tell-submissions', id })
    // Stopped part-way: stay `undoing`, with the error, so the page offers to finish it.
    else await payload.update({ collection: 'tell-submissions', id, data: { error }, overrideAccess: true }).catch(() => {})
  }
  // What couldn't be put back (a record merged away or deleted since) stays on the submission's page.
  if (!error) await claim(payload, TELL, 'undone', { collection: 'tell-submissions', id, set: { error: warnings.join(' ') || null } })
  // fail() and redirect() throw, so they stay outside the try.
  if (error) fail(`/tell/${id}`, error)
  redirect(`/tell/${id}`)
}
