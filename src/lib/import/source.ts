import type { LibTranslator } from '@/lib/translator'
import { planImport, type ImportPlan } from './plan'

/**
 * Where a sheet's tabs come from. The checks only see CSV text, so an
 * uploaded file and a Google Sheet (googleSheets.ts) go through exactly the
 * same validation, preview and import.
 */
export interface SheetTabs {
  people: string
  partnerships: string
}

export type SheetSource = () => Promise<SheetTabs>

/** Two uploaded CSV files (File → Download → CSV in Google Sheets). */
export const csvFiles =
  (people: File | null, partnerships: File | null): SheetSource =>
  async () => ({
    people: people ? await people.text() : '',
    partnerships: partnerships ? await partnerships.text() : '',
  })

export async function planSheet(source: SheetSource, t: LibTranslator): Promise<ImportPlan> {
  const tabs = await source()
  return planImport(tabs.people, t, tabs.partnerships)
}
