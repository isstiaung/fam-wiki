import fs from 'fs'
import path from 'path'
import { sqliteD1Adapter } from '@payloadcms/db-d1-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'
import { CloudflareContext, getCloudflareContext } from '@opennextjs/cloudflare'
import { GetPlatformProxyOptions } from 'wrangler'
import { r2Storage } from '@payloadcms/storage-r2'

import { adminPanelOnly } from './access/builtIns'
import { googleOAuth } from './auth/google'
import { KinshipTerms } from './globals/KinshipTerms'
import { Users } from './collections/Users'
import { Media } from './collections/Media'
import { Articles } from './collections/Articles'
import { Comments, DiscussionMessages } from './collections/Comments'
import { Entries } from './collections/Entries'
import { ParentLinks } from './collections/ParentLinks'
import { Partnerships } from './collections/Partnerships'
import { People } from './collections/People'
import { TellSubmissions } from './collections/TellSubmissions'
import { Imports } from './collections/Imports'
import { ImportSources } from './collections/ImportSources'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
const realpath = (value: string) => {
  try {
    return fs.existsSync(value) ? fs.realpathSync(value) : undefined
  } catch {
    return undefined
  }
}

const isCLI = process.argv.some((value) => {
  const resolved = realpath(value)
  if (!resolved) return false
  return (
    resolved.endsWith(path.join('payload', 'bin.js')) ||
    resolved.endsWith(path.join('next', 'dist', 'bin', 'next'))
  )
})
const isProduction = process.env.NODE_ENV === 'production'
const serverURL = (process.env.SERVER_URL || 'http://localhost:3000').replace(/\/$/, '')

const createLog =
  (level: string, fn: typeof console.log) => (objOrMsg: object | string, msg?: string) => {
    if (typeof objOrMsg === 'string') {
      fn(JSON.stringify({ level, msg: objOrMsg }))
    } else {
      fn(JSON.stringify({ level, ...objOrMsg, msg: msg ?? (objOrMsg as { msg?: string }).msg }))
    }
  }

const cloudflareLogger = {
  level: process.env.PAYLOAD_LOG_LEVEL || 'info',
  trace: createLog('trace', console.debug),
  debug: createLog('debug', console.debug),
  info: createLog('info', console.log),
  warn: createLog('warn', console.warn),
  error: createLog('error', console.error),
  fatal: createLog('fatal', console.error),
  silent: () => { },
} as any // Use PayloadLogger type when it's exported

const cloudflare =
  isCLI || !isProduction
    ? await getCloudflareContextFromWrangler()
    : await getCloudflareContext({ async: true })

/** The bucket media lives in. Direct uploads (src/lib/directUpload.ts) write to it too. */
export const mediaBucket = cloudflare.env.R2

const collections = [
  People,
  ParentLinks,
  Partnerships,
  Articles,
  Entries,
  Comments,
  DiscussionMessages,
  Media,
  Users,
  TellSubmissions,
  ImportSources,
  Imports,
]

export default buildConfig({
  serverURL,
  // Development only: dev servers on other datasets (DEV_DATA_SWITCH) each keep
  // their own sign-in, since browsers share localhost cookies across ports.
  ...(process.env.NODE_ENV === 'development' && process.env.DEV_DATA_SWITCH && process.env.PORT
    ? { cookiePrefix: `payload-${process.env.PORT}` }
    : {}),
  admin: {
    user: Users.slug,
    // A wiki reads on light pages; don't follow the OS into dark mode.
    theme: 'light',
    importMap: {
      baseDir: path.resolve(dirname),
    },
    components: {
      afterNavLinks: ['/components/admin/AdminNavLinks#AdminNavLinks'],
      // Development only, and only with DEV_DATA_SWITCH set (renders nothing otherwise).
      header: ['/components/dev/DevDataSwitch#DevDataSwitch'],
      views: {
        reviewQueue: {
          Component: '/components/admin/ReviewQueue#ReviewQueue',
          path: '/review',
        },
        importSheet: {
          Component: '/components/admin/ImportView#ImportView',
          path: '/import',
        },
        backup: {
          Component: '/components/admin/BackupView#BackupView',
          path: '/backup',
        },
      },
    },
  },
  collections,
  globals: [KinshipTerms],
  // Unused, and every extra read path is one more place access rules must hold.
  graphQL: { disable: true },
  // Without the upload and relationship blocks: they store record ids inside the
  // text, which the wiki's own editor never writes (people are linked as
  // /p/<slug> URLs), files embedded there would stay private to members, and
  // the ids would need remapping on every restore (see src/lib/backup/remap.ts).
  // Internal links are already off: no collection sets enableRichTextLink.
  editor: lexicalEditor({
    features: ({ defaultFeatures }) => defaultFeatures.filter((f) => f.key !== 'upload' && f.key !== 'relationship'),
  }),
  secret: process.env.PAYLOAD_SECRET || '',
  // Cloudflare Workers refuse more than 100,000 PBKDF2 iterations, and
  // Payload's default is 600,000: with the default no account can be made on
  // the live site at all, a Google sign-in included (the plugin gives each new
  // account a random password). Only the live Workers runtime refuses; local
  // runs accept either, so nothing local catches a wrong value here.
  auth: { passwordHashIterations: 100000 },
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  // No automatic schema push, even in dev: push rebuilds SQLite tables, and on D1
  // a rebuild nulls every foreign key pointing at the table (see
  // tests/unit/migrations.spec.ts). Change the schema with migrations only.
  db: sqliteD1Adapter({ binding: cloudflare.env.D1, push: false }),
  logger: isProduction ? cloudflareLogger : undefined,
  plugins: [
    googleOAuth(serverURL),
    r2Storage({
      bucket: mediaBucket,
      collections: { media: true },
    }),
  ],
  // The collections Payload adds itself (locks, preferences) are for the admin panel only.
}).then((config) =>
  adminPanelOnly(
    config,
    collections.map((collection) => collection.slug),
  ),
)

// Adapted from https://github.com/opennextjs/opennextjs-cloudflare/blob/d00b3a13e42e65aad76fba41774815726422cc39/packages/cloudflare/src/api/cloudflare-context.ts#L328C36-L328C46
function getCloudflareContextFromWrangler(): Promise<CloudflareContext> {
  return import(/* webpackIgnore: true */ `${'__wrangler'.replaceAll('_', '')}`).then(
    ({ getPlatformProxy }) =>
      getPlatformProxy({
        environment: process.env.CLOUDFLARE_ENV,
        remoteBindings: isProduction,
        // LOCAL_STATE_PATH points local D1 and R2 at another folder than
        // .wrangler/state/v3, e.g. a fresh empty site to test a restore on.
        ...(process.env.LOCAL_STATE_PATH ? { persist: { path: process.env.LOCAL_STATE_PATH } } : {}),
      } satisfies GetPlatformProxyOptions),
  )
}
