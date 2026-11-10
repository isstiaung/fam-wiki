'use server'

import { notFound, redirect } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'

import { canExtract } from '@/lib/extract'
import { applyTelling, loadSnapshot, undoTelling } from '@/lib/tell/apply'
import { MAX_INPUT_CHARS, Proposal, tellEnabled } from '@/lib/tell/proposal'
import { Decisions, planTelling } from '@/lib/tell/review'
import { readSubmission, transcriptOf } from '@/lib/tell/submit'
import { isAudioOrVideo } from '@/lib/transcribe'
import { mimeTypeOf } from '@/lib/uploadRules'
import { saveUploads } from '@/lib/uploads'
import { requireViewer } from '@/lib/viewer'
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

/** Read a failed or interrupted submission again. */
export async function readAgain(formData: FormData) {
  const id = Number(firstId(formData, 'id'))
  const viewer = await requireAdmin(`/tell/${id}`)
  const submission = await viewer.payload.findByID({ collection: 'tell-submissions', id, depth: 0, overrideAccess: true })
  if (['reading', 'failed', 'ready'].includes(submission.status) && tellEnabled()) {
    await readSubmission(viewer.payload, id, await getTranslations('lib'))
  }
  redirect(`/tell/${id}`)
}

export interface ApplyState {
  errors: string[]
  warnings: string[]
}

/** Check the admin's ticks against the tree and apply them, live, as one change set. */
export async function applyReview(_prev: ApplyState, formData: FormData): Promise<ApplyState> {
  const id = Number(firstId(formData, 'id'))
  const viewer = await requireAdmin(`/tell/${id}`)
  const tLib = await getTranslations('lib')
  const submission = await viewer.payload.findByID({ collection: 'tell-submissions', id, depth: 0, overrideAccess: true })
  if (submission.status !== 'ready') redirect(`/tell/${id}`)

  const proposal = Proposal.safeParse(submission.proposal)
  let raw: unknown = null
  try {
    raw = JSON.parse(String(formData.get('decisions') ?? ''))
  } catch {
    // Reported below as a mismatch.
  }
  const decisions = Decisions.safeParse(raw)
  if (!proposal.success || !decisions.success) return { errors: [tLib('tell.wrongShape')], warnings: [] }

  const plan = planTelling(proposal.data, decisions.data, await loadSnapshot(viewer.payload), tLib)
  if (plan.errors.length) return { errors: plan.errors, warnings: plan.warnings }
  // Claim the submission first, so a double click or a second tab can't apply it twice.
  const claimed = await viewer.payload.update({
    collection: 'tell-submissions',
    where: { and: [{ id: { equals: id } }, { status: { equals: 'ready' } }] },
    data: { status: 'applying' },
    overrideAccess: true,
  })
  if (!claimed.docs.length) redirect(`/tell/${id}`)
  try {
    const applied = await applyTelling(viewer.payload, plan, viewer.user, tLib, {
      source: typeof submission.source === 'number' ? submission.source : null,
    })
    await viewer.payload.update({
      collection: 'tell-submissions',
      id,
      data: { status: 'applied', applied: applied as never, changeSet: applied.changeSet },
      overrideAccess: true,
    })
  } catch (e) {
    // applyTelling has already rolled back what it wrote; let the admin try again.
    await viewer.payload.update({ collection: 'tell-submissions', id, data: { status: 'ready' }, overrideAccess: true })
    return { errors: [e instanceof Error ? e.message : String(e)], warnings: plan.warnings }
  }
  redirect(`/tell/${id}`)
}

/** Undo an applied submission, all or nothing. */
export async function undoSubmission(formData: FormData) {
  const id = Number(firstId(formData, 'id'))
  const viewer = await requireAdmin(`/tell/${id}`)
  const submission = await viewer.payload.findByID({ collection: 'tell-submissions', id, depth: 0, overrideAccess: true })
  let error: string | undefined
  try {
    await undoTelling(viewer.payload, submission, await getTranslations('lib'))
    await viewer.payload.update({ collection: 'tell-submissions', id, data: { status: 'undone' }, overrideAccess: true })
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  // fail() and redirect() throw, so they stay outside the try.
  if (error) fail(`/tell/${id}`, error)
  redirect(`/tell/${id}`)
}
