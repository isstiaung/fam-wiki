import { withPayload } from '@payloadcms/next/withPayload'
import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

const nextConfig: NextConfig = {
  // One `next dev` per folder: a second dev server on another dataset (see
  // DEV_DATA_SWITCH) needs its own, e.g. NEXT_DIST_DIR=.next-worst.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // Keep the dev-only Next.js badge clear of the sidebar's Sign out button.
  devIndicators: { position: 'bottom-right' },
  experimental: {
    // The default is 1 MB, too small for a phone photo. Files sent with a form
    // stay under FORM_FILES_LIMIT (src/lib/uploadRules.ts); bigger ones go
    // straight to R2. The extra megabyte is for the text fields.
    serverActions: { bodySizeLimit: '25mb' },
  },
  images: {
    localPatterns: [
      {
        pathname: '/api/media/file/**',
      },
    ],
  },
  // Packages with Cloudflare Workers (workerd) specific code
  // Read more: https://opennext.js.org/cloudflare/howtos/workerd
  serverExternalPackages: ['jose', 'pg-cloudflare'],

  // Your Next.js config here
  webpack: (webpackConfig) => {
    webpackConfig.resolve.extensionAlias = {
      '.cjs': ['.cts', '.cjs'],
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
    }

    return webpackConfig
  },
}

export default withPayload(withNextIntl(nextConfig), { devBundleServerPackages: false })
