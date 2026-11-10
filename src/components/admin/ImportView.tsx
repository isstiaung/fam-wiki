import type { AdminViewServerProps } from 'payload'

import { DefaultTemplate } from '@payloadcms/next/templates'
import { Banner, Button, Gutter } from '@payloadcms/ui'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages, getTranslations } from 'next-intl/server'
import React from 'react'

import { isAdmin } from '@/access'
import { formatDateTime } from '@/lib/dates'
import { recentImports } from '@/lib/import/apply'
import { undoImportAction } from './importActions'
import { ImportForm } from './ImportForm'

/** Seed or extend the tree from the template spreadsheet, or a GEDCOM file from another family tree app. */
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

  const imports = await recentImports(req.payload)
  const done = typeof searchParams?.done === 'string' ? searchParams.done : undefined
  const error = typeof searchParams?.error === 'string' ? searchParams.error : undefined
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
      {done && <Banner type="success">{done}</Banner>}
      {error && <Banner type="error">{error}</Banner>}
      <NextIntlClientProvider messages={{ admin }}>
        <ImportForm />
        <h2 id="gedcom">{t('gedcomTitle')}</h2>
        <p className="fw-lede">{t('gedcomInstructions')}</p>
        <ImportForm source="gedcom" />
      </NextIntlClientProvider>

      {imports.length > 0 && (
        <>
          <h2>{t('pastImports')}</h2>
          <table className="fw-table">
            <tbody>
              {imports.map((i) => (
                <tr key={i.changeSet}>
                  <td>{t('pastImport', { when: formatDateTime(i.createdAt), people: i.people })}</td>
                  <td className="fw-actions">
                    <form action={undoImportAction}>
                      <input type="hidden" name="changeSet" value={i.changeSet} />
                      <Button type="submit" buttonStyle="secondary" size="small" margin={false}>
                        {t('undo')}
                      </Button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>,
  )
}
