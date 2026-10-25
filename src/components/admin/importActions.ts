'use server'

import { headers } from 'next/headers.js'
import { redirect } from 'next/navigation.js'
import { getPayload } from 'payload'

import { isAdmin } from '@/access'
import { applyImport, undoImport } from '@/lib/import/apply'
import { planImport } from '@/lib/import/plan'
import config from '@/payload.config'
import type { User } from '@/payload-types'

export interface ImportState {
  checked?: { people: number; links: number; partnerships: number }
  errors: string[]
  warnings: string[]
  imported?: { people: number; links: number; partnerships: number; changeSet: string }
}

async function adminPayload() {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  if (!isAdmin(user)) throw new Error('Only admins can import.')
  return { payload, user: user as User }
}

const MAX_BYTES = 5 * 1024 * 1024

async function readCsv(formData: FormData, name: string) {
  const file = formData.get(name)
  if (!(file instanceof File) || file.size === 0) return ''
  if (file.size > MAX_BYTES) throw new Error(`${file.name} is over 5 MB.`)
  return file.text()
}

/** Check the sheets, and import them too when the "import" button was used. */
export async function checkOrImport(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const { payload, user } = await adminPayload()
  try {
    const plan = planImport(await readCsv(formData, 'people'), await readCsv(formData, 'partnerships'))
    const state: ImportState = {
      checked: { people: plan.people.length, links: plan.parentLinks.length, partnerships: plan.partnerships.length },
      errors: plan.errors,
      warnings: plan.warnings,
    }
    if (formData.get('intent') === 'import' && !plan.errors.length) {
      // Drop `checked` so Import is disabled until the next Check: clicking
      // it again would import the whole sheet a second time.
      return { errors: [], warnings: plan.warnings, imported: await applyImport(payload, plan, user) }
    }
    return state
  } catch (e) {
    return { errors: [e instanceof Error ? e.message : 'Something went wrong.'], warnings: [] }
  }
}

export async function undoImportAction(formData: FormData) {
  const { payload } = await adminPayload()
  let query: string
  try {
    const removed = await undoImport(payload, String(formData.get('changeSet') ?? ''))
    query = `done=${encodeURIComponent(`Removed ${removed} people and their links.`)}`
  } catch (e) {
    query = `error=${encodeURIComponent(e instanceof Error ? e.message : 'Something went wrong.')}`
  }
  // redirect() throws, so it stays outside the try.
  redirect(`/admin/import?${query}`)
}
