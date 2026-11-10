import type { createTranslator, Messages } from 'next-intl'

/**
 * The 'lib' messages, for library code that produces text people read (dates,
 * categories, recent changes, import errors). Library functions take one as
 * an argument instead of looking it up, so they work the same on the server,
 * in the browser and in unit tests. Pass `useTranslations('lib')`,
 * `await getTranslations('lib')`, or in tests
 * `createTranslator({ locale: 'en', messages, namespace: 'lib' })`.
 */
export type LibTranslator = ReturnType<typeof createTranslator<Messages, 'lib'>>
