/**
 * Interface languages. Only English so far; relationship names have their
 * own setting (see lib/family/kinship/terms.ts). To add one, copy
 * src/messages/en to a new folder, translate it, and list it here.
 */
export const UI_LOCALES = ['en'] as const
export type UiLocale = (typeof UI_LOCALES)[number]
export const DEFAULT_LOCALE: UiLocale = 'en'
