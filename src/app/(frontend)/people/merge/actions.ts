'use server'

import { notFound, redirect } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'

import { applyMerge, loadMerge, mergeLog, mergeStamp, undoMerge } from '@/lib/merge/apply'
import { ARTICLE_CHOICES, MERGE_FIELDS, planMerge, type MergeChoices, type Side } from '@/lib/merge/plan'
import { requireViewer } from '@/lib/viewer'
import { fail, firstId, oneOf, text } from '../../formInput'

// Admins only: a merge writes live (admins approve their own changes) and
// deletes a person. Every action re-checks.

async function requireAdmin(returnTo: string) {
  const viewer = await requireViewer(returnTo)
  if (viewer.role !== 'admin') notFound()
  return viewer
}

/** Merge `removed` into `kept` with the admin's choices, all or nothing. */
export async function mergePeople(formData: FormData) {
  const kept = Number(firstId(formData, 'kept'))
  const removed = Number(firstId(formData, 'removed'))
  const back = `/people/merge?a=${kept}&b=${removed}&keep=${kept}`
  const viewer = await requireAdmin(back)
  const t = await getTranslations('merge')
  const tLib = await getTranslations('lib')

  const fields: MergeChoices['fields'] = {}
  for (const field of MERGE_FIELDS) {
    const side = text(formData, `field.${field}`, 10)
    if (side) fields[field] = oneOf<Side>(side, ['kept', 'removed'], 'kept')
  }
  const choices: MergeChoices = { fields, article: oneOf(text(formData, 'article', 10), ARTICLE_CHOICES, 'append') }

  const loaded = kept && removed ? await loadMerge(viewer.payload, kept, removed) : null
  if (!loaded) fail('/people/merge', t('pick.notFound'))
  // Someone edited one of them, or something they're in, since the comparison was shown.
  if (mergeStamp(loaded) !== text(formData, 'seen', 100)) fail(back, t('changedSince'))
  const plan = planMerge(loaded.ctx, choices, tLib)
  if (plan.errors.length) fail(back, plan.errors.join(' '))

  let logId: string | undefined
  let error: string | undefined
  try {
    logId = (await applyMerge(viewer.payload, loaded, plan, viewer.user, tLib)).id
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  // fail() and redirect() throw, so they stay outside the try.
  if (error || !logId) fail(back, t('failed', { message: error ?? '' }))
  redirect(`/people/merge/${logId}`)
}

/** Undo a merge: the copy comes back with what moved. */
export async function undoPeopleMerge(formData: FormData) {
  const id = text(formData, 'id', 40)
  const viewer = await requireAdmin(`/people/merge/${id}`)
  const log = await mergeLog(viewer.payload, id)
  if (!log) notFound()
  let error: string | undefined
  try {
    await undoMerge(viewer.payload, log, viewer.user, await getTranslations('lib'))
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  if (error) fail(`/people/merge/${id}`, error)
  redirect(`/people/merge/${id}`)
}
