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
    // One build worker. Each worker starts its own local Cloudflare runtime on
    // the same `.wrangler/state` files, and ten starting at once race to open
    // them: the losers stop the build with "database is locked"
    // (SQLITE_BUSY_RECOVERY), more often than not. One has nobody to race.
    cpus: 1,
    // The default is 1 MB, too small for a phone photo. Files sent with a form
    // stay under FORM_FILES_LIMIT (src/lib/uploadRules.ts); bigger ones go
    // straight to R2. The extra megabyte is for the text fields.
    serverActions: { bodySizeLimit: '25mb' },
  },
  // Keep the whole site out of search engines. A header rather than a
  // robots.txt: a crawler that is told not to look can still list the address,
  // and the host may put its own robots.txt in front of ours.
  headers: async () => [
    { source: '/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] },
  ],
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
