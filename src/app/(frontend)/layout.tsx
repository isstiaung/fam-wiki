import {
  Noto_Sans,
  Noto_Sans_Devanagari,
  Noto_Sans_Kannada,
  Noto_Sans_Malayalam,
  Noto_Sans_Tamil,
  Noto_Sans_Telugu,
  Noto_Serif,
} from 'next/font/google'
import { NextIntlClientProvider } from 'next-intl'
import { getLocale } from 'next-intl/server'
import React from 'react'

import { DevDataSwitch } from '@/components/dev/DevDataSwitch'
import './styles.css'

// One family across every script the family writes in, so Tamil, Telugu,
// Hindi, Kannada, Malayalam and English sit together without mismatched
// glyphs. Each script's file downloads only when a page uses it.
const sans = Noto_Sans({ subsets: ['latin'], variable: '--font-noto-sans', display: 'swap' })
const serif = Noto_Serif({ subsets: ['latin'], variable: '--font-noto-serif', display: 'swap' })
const tamil = Noto_Sans_Tamil({ subsets: ['tamil'], variable: '--font-noto-tamil', display: 'swap' })
const telugu = Noto_Sans_Telugu({ subsets: ['telugu'], variable: '--font-noto-telugu', display: 'swap' })
const devanagari = Noto_Sans_Devanagari({
  subsets: ['devanagari'],
  variable: '--font-noto-devanagari',
  display: 'swap',
})
const kannada = Noto_Sans_Kannada({ subsets: ['kannada'], variable: '--font-noto-kannada', display: 'swap' })
const malayalam = Noto_Sans_Malayalam({ subsets: ['malayalam'], variable: '--font-noto-malayalam', display: 'swap' })

export const metadata = {
  description: 'Our family, together in one place.',
  title: { default: 'Family Wiki', template: '%s · Family Wiki' },
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang={await getLocale()}
      className={[sans, serif, tamil, telugu, devanagari, kannada, malayalam].map((f) => f.variable).join(' ')}
    >
      <body>
        {/* Hands the interface strings to client components. */}
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
        <DevDataSwitch />
      </body>
    </html>
  )
}
