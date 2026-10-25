'use server'

import { headers } from 'next/headers.js'
import { redirect } from 'next/navigation.js'
import { getPayload } from 'payload'

import { isAdmin } from '@/access'
import {
  decideClaim,
  isModerated,
  publishChangeSet,
  publishDraft,
  rejectChangeSet,
  rejectDraft,
} from '@/lib/moderation'
import config from '@/payload.config'

async function asAdmin(run: (payload: Awaited<ReturnType<typeof getPayload>>) => Promise<void>, done: string) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  if (!isAdmin(user)) throw new Error('Only admins can review changes.')

  let error: string | undefined
  try {
    await run(payload)
  } catch (e) {
    error = e instanceof Error ? e.message : 'Something went wrong.'
  }
  // redirect() throws, so it stays outside the try.
  redirect(`/admin/review?${error ? `error=${encodeURIComponent(error)}` : `done=${done}`}`)
}

const field = (formData: FormData, name: string) => String(formData.get(name) ?? '')

function change(formData: FormData) {
  const collection = field(formData, 'collection')
  const id = field(formData, 'id')
  if (!isModerated(collection) || !id) throw new Error('Unknown change.')
  return { collection, id }
}

export async function publishChange(formData: FormData) {
  await asAdmin(async (payload) => {
    const { collection, id } = change(formData)
    await publishDraft(payload, collection, id)
  }, 'publish')
}

export async function rejectChange(formData: FormData) {
  await asAdmin(async (payload) => {
    const { collection, id } = change(formData)
    await rejectDraft(payload, collection, id)
  }, 'reject')
}

export async function publishSet(formData: FormData) {
  await asAdmin(async (payload) => {
    await publishChangeSet(payload, field(formData, 'changeSet'))
  }, 'publish')
}

export async function rejectSet(formData: FormData) {
  await asAdmin(async (payload) => {
    await rejectChangeSet(payload, field(formData, 'changeSet'))
  }, 'reject')
}

export async function approveClaim(formData: FormData) {
  await asAdmin((payload) => decideClaim(payload, field(formData, 'user'), true), 'publish')
}

export async function rejectClaim(formData: FormData) {
  await asAdmin((payload) => decideClaim(payload, field(formData, 'user'), false), 'reject')
}
