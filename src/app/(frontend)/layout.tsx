import {
  Noto_Sans,
  Noto_Sans_Devanagari,
  Noto_Sans_Kannada,
  Noto_Sans_Malayalam,
  Noto_Sans_Tamil,
  Noto_Sans_Telugu,
  Noto_Serif,
} from 'next/font/google'
import type { Viewport } from 'next'
import { NextIntlClientProvider } from 'next-intl'
import { getLocale } from 'next-intl/server'
import React from 'react'

import { DevDataSwitch } from '@/components/dev/DevDataSwitch'
import './styles.css'

// One family across every script the family writes in, so Tamil, Telugu,
// Hindi, Kannada, Malayalam and English sit together without mismatched
// glyphs. Latin, Tamil, Telugu and Devanagari are on every page (the sidebar
// names the relationship languages), so they're preloaded. Noto Sans has its
// own Devanagari, which body text uses ahead of Noto Sans Devanagari (that one
// only serves serif headings), so preload Noto Sans's. Kannada, Malayalam and
// the serif Devanagari download only when a page uses them, so they don't
// hold up the rest. Matched fallbacks keep text still while these swap in
// (styles.css).
const sans = Noto_Sans({
  subsets: ['latin', 'devanagari'],
  variable: '--font-noto-sans',
  display: 'swap',
  // Sized for both weights in styles.css.
  adjustFontFallback: false,
  fallback: ['Noto Sans Fallback'],
})
const serif = Noto_Serif({
  subsets: ['latin'],
  variable: '--font-noto-serif',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['Noto Serif Fallback'],
})
const tamil = Noto_Sans_Tamil({ subsets: ['tamil'], variable: '--font-noto-tamil', display: 'swap' })
const telugu = Noto_Sans_Telugu({ subsets: ['telugu'], variable: '--font-noto-telugu', display: 'swap' })
const devanagari = Noto_Sans_Devanagari({
  subsets: ['devanagari'],
  variable: '--font-noto-devanagari',
  display: 'swap',
  preload: false,
})
const kannada = Noto_Sans_Kannada({
  subsets: ['kannada'],
  variable: '--font-noto-kannada',
  display: 'swap',
  preload: false,
})
const malayalam = Noto_Sans_Malayalam({
  subsets: ['malayalam'],
  variable: '--font-noto-malayalam',
  display: 'swap',
  preload: false,
})

export const metadata = {
  description: 'Our family, together in one place.',
  title: { default: 'Family Wiki', template: '%s · Family Wiki' },
  // The home-screen icon on iPhones and iPads.
  icons: { apple: '/icon-192.png' },
  // A private site: nothing here belongs in a search engine, the sign-in page
  // included. (next.config.ts sends the same as a header, for what isn't a page.)
  robots: { index: false, follow: false },
}

// On phones: draw edge to edge under the notch and home indicator (the shell
// pads itself clear of them with env(safe-area-inset-*)); on Android the
// keyboard shrinks the page instead of covering it; the browser bar and status
// bar take the colour of the page's top (white; the wiki has no dark mode).
// Zooming stays on.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  themeColor: '#ffffff',
  colorScheme: 'light',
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
