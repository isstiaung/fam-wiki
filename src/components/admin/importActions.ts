'use server'

import { headers } from 'next/headers.js'
import { getTranslations } from 'next-intl/server'
import { getPayload } from 'payload'

import { isAdmin } from '@/access'
import { planGedcom } from '@/lib/gedcom/import'
import {
  finishImport,
  importStep,
  signOps,
  startImport,
  STEP_SIZE,
  undoImport,
  type ImportOps,
  type Signed,
  type Stage,
  type UndoProgress,
} from '@/lib/import/apply'
import { diffImport } from '@/lib/import/diff'
import { readGoogleSheet, serviceAccountFromEnv, SheetError, sheetErrorMessage } from '@/lib/import/googleSheets'
import { buildPreview, type ImportPreview } from '@/lib/import/preview'
import { csvFiles, planSheet } from '@/lib/import/source'
import { IMPORT_FIELDS, type ImportField } from '@/lib/import/values'
import { loadWikiState } from '@/lib/import/wiki'
import config from '@/payload.config'
import type { User } from '@/payload-types'

export interface CheckedImport {
  source: string
  /** Remembered with the sheet's name when the import goes ahead. */
  sheetUrl?: string
  found: { people: number; links: number; partnerships: number }
  preview: ImportPreview
  ops: ImportOps
}

export interface ImportState {
  errors: string[]
  warnings: string[]
  checked?: CheckedImport
}

async function adminPayload() {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  if (!isAdmin(user)) throw new Error((await getTranslations('admin'))('import.onlyAdmins'))
  return { payload, user: user as User }
}

const MAX_BYTES = 5 * 1024 * 1024
/** A GEDCOM file of a few thousand people is a few MB; the server action limit is 25 MB. */
const MAX_GEDCOM_BYTES = 20 * 1024 * 1024
const MAX_NAME = 80

async function file(formData: FormData, name: string, max = MAX_BYTES) {
  const value = formData.get(name)
  if (!(value instanceof File) || value.size === 0) return null
  if (value.size > max) {
    throw new Error((await getTranslations('admin'))('import.tooBig', { file: value.name, mb: max / 1024 / 1024 }))
  }
  return value
}

/**
 * Check a sheet (uploaded CSVs or a Google Sheet) or a GEDCOM file against
 * the wiki: what an import would add, update and leave alone. Writes nothing.
 */
export async function checkImport(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const t = await getTranslations('admin')
  const tLib = await getTranslations('lib')
  try {
    const { payload } = await adminPayload()
    const source = String(formData.get('sourceName') ?? '').trim()
    if (!source) return { errors: [t('import.nameNeeded')], warnings: [] }
    if (source.length > MAX_NAME) return { errors: [t('import.nameTooLong', { max: MAX_NAME })], warnings: [] }

    const from = String(formData.get('from') ?? '')
    let sheetUrl: string | undefined
    let plan
    if (from === 'gedcom') {
      plan = planGedcom((await (await file(formData, 'gedcom', MAX_GEDCOM_BYTES))?.text()) ?? '', tLib)
    } else if (from === 'google') {
      const account = serviceAccountFromEnv()
      if (!account) return { errors: [t('import.googleOff')], warnings: [] }
      sheetUrl = String(formData.get('sheetUrl') ?? '').trim()
      try {
        plan = await planSheet(() => readGoogleSheet(sheetUrl!, account, fetch), tLib)
      } catch (e) {
        if (e instanceof SheetError) return { errors: [sheetErrorMessage(e, tLib, account)], warnings: [] }
        throw e
      }
    } else {
      plan = await planSheet(csvFiles(await file(formData, 'people'), await file(formData, 'partnerships')), tLib)
    }
    if (plan.errors.length) return { errors: plan.errors, warnings: plan.warnings }

    const wiki = await loadWikiState(payload, source)
    const diff = diffImport(plan, source, wiki, tLib)
    if (diff.errors.length) return { errors: diff.errors, warnings: plan.warnings }
    const matched = wiki.people.filter((p) => p.importSource === source).length
    return {
      errors: [],
      warnings: [...plan.warnings, ...diff.warnings],
      checked: {
        source,
        sheetUrl,
        found: { people: plan.people.length, links: plan.parentLinks.length, partnerships: plan.partnerships.length },
        preview: buildPreview(plan, diff, matched, tLib),
        ops: signOps(payload, source, diff, plan.fields ?? [...IMPORT_FIELDS]),
      },
    }
  } catch (e) {
    return { errors: [e instanceof Error ? e.message : t('somethingWentWrong')], warnings: [] }
  }
}

export type StepInput =
  | { stage: 'start'; source: string; sheetUrl?: string }
  | { stage: Stage; changeSet: string; items: Signed[]; useSheet?: Record<string, ImportField[]> }
  | { stage: 'finish'; changeSet: string }

export interface StepResult {
  changeSet?: string
  notes?: string[]
  imported?: { people: number; updated: number; links: number; partnerships: number }
  error?: string
}

/**
 * One request of an import the browser drives (see STEP_SIZE): open it,
 * write a batch at a time, then finish. Errors come back as text, since a
 * thrown error's message doesn't reach the browser in production.
 */
export async function importStepAction(input: StepInput): Promise<StepResult> {
  const t = await getTranslations('admin')
  const tLib = await getTranslations('lib')
  try {
    const { payload, user } = await adminPayload()
    if (input.stage === 'start') {
      const source = String(input.source ?? '').trim()
      if (!source || source.length > MAX_NAME) return { error: t('import.nameNeeded') }
      return { changeSet: await startImport(payload, user, source, input.sheetUrl || undefined) }
    }
    if (input.stage === 'finish') return { imported: await finishImport(payload, input.changeSet, tLib) }
    if (!Array.isArray(input.items) || input.items.length > STEP_SIZE) return { error: tLib('import.notChecked') }
    return await importStep(payload, user, input.changeSet, input.stage, input.items, input.useSheet ?? {}, tLib)
  } catch (e) {
    return { error: e instanceof Error ? e.message : t('somethingWentWrong') }
  }
}

/**
 * One batch of an undo; the browser calls again until it's done. `abandon`:
 * the import's own run gives up after a failed batch (it may undo while still
 * `applying`; Past imports' Undo may not).
 */
export async function undoImportStep(changeSet: string, abandon = false): Promise<UndoProgress | { error: string }> {
  const t = await getTranslations('admin')
  try {
    const { payload } = await adminPayload()
    return await undoImport(payload, String(changeSet ?? ''), await getTranslations('lib'), { abandon: abandon === true })
  } catch (e) {
    return { error: e instanceof Error ? e.message : t('somethingWentWrong') }
  }
}
