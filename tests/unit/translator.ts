import { createTranslator } from 'next-intl'

import messages from '@/messages/en'

/** The English 'lib' translator, as pages pass it to library code. */
export const t = createTranslator({ locale: 'en', messages, namespace: 'lib' })
