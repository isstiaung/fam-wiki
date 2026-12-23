import type { AdminViewServerProps } from 'payload'

import { DefaultTemplate } from '@payloadcms/next/templates'
import { Gutter } from '@payloadcms/ui'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages, getTranslations } from 'next-intl/server'
import React from 'react'

import { isAdmin } from '@/access'
import { formatDateTime } from '@/lib/dates'
import { recentImports } from '@/lib/import/apply'
import { serviceAccountFromEnv } from '@/lib/import/googleSheets'
import { ImportForm } from './ImportForm'
import { PastImports } from './PastImports'

/** Seed, extend or update the tree from the template spreadsheet, or a GEDCOM file from another family tree app. */
export async function ImportView({ initPageResult, params, searchParams, user }: AdminViewServerProps) {
  const { req } = initPageResult
  const t = await getTranslations('admin.import')
  const template = (children: React.ReactNode) => (
    <DefaultTemplate
      i18n={req.i18n}
      locale={initPageResult.locale}
      params={params}
      payload={req.payload}
      permissions={initPageResult.permissions}
      searchParams={searchParams}
      user={user ?? undefined}
      visibleEntities={initPageResult.visibleEntities}
    >
      <Gutter className="fw-admin">{children}</Gutter>
    </DefaultTemplate>
  )

  // Custom admin views are public by default.
  if (!isAdmin(user)) return template(<p>{t('onlyAdmins')}</p>)

  const [imports, sources] = await Promise.all([
    recentImports(req.payload),
    req.payload.find({
      collection: 'import-sources',
      pagination: false,
      depth: 0,
      sort: '-updatedAt',
      overrideAccess: true,
    }),
  ])
  const known = sources.docs.map((s) => ({ name: s.name, sheetUrl: s.sheetUrl }))
  // Only the address to share the sheet with reaches the page, never the key.
  const serviceAccount = serviceAccountFromEnv()?.email ?? null
  // Payload's admin layout has no NextIntlClientProvider, so hand the form its strings here.
  const { admin } = await getMessages()

  return template(
    <>
      <h1>{t('title')}</h1>
      <p className="fw-lede">
        {t.rich('instructions', {
          people: (chunks) => (
            <a href="/templates/people.csv" download>
              {chunks}
            </a>
          ),
          partnerships: (chunks) => (
            <a href="/templates/partnerships.csv" download>
              {chunks}
            </a>
          ),
        })}
      </p>
      <NextIntlClientProvider messages={{ admin }}>
        <ImportForm sources={known} serviceAccount={serviceAccount} />
        <h2 id="gedcom">{t('gedcomTitle')}</h2>
        <p className="fw-lede">{t('gedcomInstructions')}</p>
        <ImportForm source="gedcom" sources={known} />

        {imports.length > 0 && <h2>{t('pastImports')}</h2>}
        <PastImports
          imports={imports.map((i) => ({
            changeSet: i.changeSet,
            when: formatDateTime(i.createdAt),
            source: i.source,
            people: i.people,
            updated: i.updated,
            unfinished: i.unfinished,
            state: i.state,
          }))}
        />
      </NextIntlClientProvider>
    </>,
  )
}
