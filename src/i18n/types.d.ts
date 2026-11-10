import type messages from '../messages/en'
import type { UiLocale } from './config'

// Typed keys: t('shell.nope') fails to compile.
declare module 'next-intl' {
  interface AppConfig {
    Locale: UiLocale
    Messages: typeof messages
  }
}
