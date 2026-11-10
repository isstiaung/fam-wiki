import type { AdminViewServerProps } from 'payload'

import { DefaultTemplate } from '@payloadcms/next/templates'
import { Gutter } from '@payloadcms/ui'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages, getTranslations } from 'next-intl/server'
import React from 'react'

import { isAdmin } from '@/access'
import { formatDateTime } from '@/lib/dates'
import { recentImports } from '@/lib/import/apply'
import { undoImportAction } from './importActions'
import { ImportForm } from './ImportForm'

/** Seed or extend the tree from the template spreadsheet. */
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
      <Gutter>{children}</Gutter>
    </DefaultTemplate>
  )

  // Custom admin views are public by default.
  if (!isAdmin(user)) return template(<p>{t('onlyAdmins')}</p>)

  const imports = await recentImports(req.payload)
  const done = typeof searchParams?.done === 'string' ? searchParams.done : undefined
  const error = typeof searchParams?.error === 'string' ? searchParams.error : undefined
  // Payload's admin layout has no NextIntlClientProvider, so hand the form its strings here.
  const { admin } = await getMessages()

  return template(
    <>
      <h1>{t('title')}</h1>
      <p>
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
      {done && <p>{done}</p>}
      {error && <p style={{ color: 'var(--theme-error-500)' }}>{error}</p>}
      <NextIntlClientProvider messages={{ admin }}>
        <ImportForm />
      </NextIntlClientProvider>

      {imports.length > 0 && (
        <>
          <h2 style={{ marginTop: 32 }}>{t('pastImports')}</h2>
          <ul>
            {imports.map((i) => (
              <li key={i.changeSet}>
                {t('pastImport', { when: formatDateTime(i.createdAt), people: i.people })}{' '}
                <form action={undoImportAction} style={{ display: 'inline' }}>
                  <input type="hidden" name="changeSet" value={i.changeSet} />
                  <button type="submit">{t('undo')}</button>
                </form>
              </li>
            ))}
          </ul>
        </>
      )}
    </>,
  )
}
