import { getRequestConfig } from 'next-intl/server'

import { DEFAULT_LOCALE, type UiLocale } from './config'

// Static imports: Workers have no filesystem to read message files from.
const catalogs: Record<UiLocale, () => Promise<{ default: Record<string, unknown> }>> = {
  en: () => import('../messages/en'),
}

/** Per request: which interface language, its strings, and the family's time zone. */
export default getRequestConfig(async () => {
  // Everyone reads English for now; a per-account choice slots in here.
  const locale: UiLocale = DEFAULT_LOCALE
  return {
    locale,
    messages: (await catalogs[locale]()).default,
    timeZone: process.env.DISPLAY_TIMEZONE || 'Asia/Kolkata',
  }
})
