'use server'

import { headers } from 'next/headers.js'
import { redirect } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'
import { getPayload } from 'payload'

import { isAdmin } from '@/access'
import {
  ChangedSinceReview,
  decideClaim,
  isModerated,
  publishChangeSet,
  publishDraft,
  rejectChangeSet,
  rejectDraft,
} from '@/lib/moderation'
import config from '@/payload.config'

type Run = (payload: Awaited<ReturnType<typeof getPayload>>, t: Translators) => Promise<void>
interface Translators {
  admin: Awaited<ReturnType<typeof getTranslations<'admin'>>>
  lib: Awaited<ReturnType<typeof getTranslations<'lib'>>>
}

async function asAdmin(run: Run, done: string) {
  const t: Translators = { admin: await getTranslations('admin'), lib: await getTranslations('lib') }
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  if (!isAdmin(user)) throw new Error(t.admin('review.onlyAdmins'))

  let error: string | undefined
  try {
    await run(payload, t)
  } catch (e) {
    error =
      e instanceof ChangedSinceReview
        ? t.admin('review.changedSinceReview')
        : e instanceof Error
          ? e.message
          : t.admin('somethingWentWrong')
  }
  // redirect() throws, so it stays outside the try.
  redirect(`/admin/review?${error ? `error=${encodeURIComponent(error)}` : `done=${done}`}`)
}

const field = (formData: FormData, name: string) => String(formData.get(name) ?? '')

function change(formData: FormData, t: Translators) {
  const collection = field(formData, 'collection')
  const id = field(formData, 'id')
  if (!isModerated(collection) || !id) throw new Error(t.admin('review.unknownChange'))
  return { collection, id }
}

export async function publishChange(formData: FormData) {
  await asAdmin(async (payload, t) => {
    const { collection, id } = change(formData, t)
    await publishDraft(payload, collection, id, field(formData, 'seen') || undefined)
  }, 'publish')
}

export async function rejectChange(formData: FormData) {
  await asAdmin(async (payload, t) => {
    const { collection, id } = change(formData, t)
    await rejectDraft(payload, collection, id, field(formData, 'seen') || undefined)
  }, 'reject')
}

export async function publishSet(formData: FormData) {
  await asAdmin(async (payload) => {
    await publishChangeSet(payload, field(formData, 'changeSet'), field(formData, 'seen') || undefined)
  }, 'publish')
}

export async function rejectSet(formData: FormData) {
  await asAdmin(async (payload) => {
    await rejectChangeSet(payload, field(formData, 'changeSet'), field(formData, 'seen') || undefined)
  }, 'reject')
}

export async function approveClaim(formData: FormData) {
  await asAdmin((payload, t) => decideClaim(payload, field(formData, 'user'), true, t.lib), 'publish')
}

export async function rejectClaim(formData: FormData) {
  await asAdmin((payload, t) => decideClaim(payload, field(formData, 'user'), false, t.lib), 'reject')
}
