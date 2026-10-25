import type { AdminViewServerProps } from 'payload'

import { DefaultTemplate } from '@payloadcms/next/templates'
import { Gutter } from '@payloadcms/ui'
import React from 'react'

import { isAdmin } from '@/access'
import { formatDateTime } from '@/lib/dates'
import { recentImports } from '@/lib/import/apply'
import { undoImportAction } from './importActions'
import { ImportForm } from './ImportForm'

/** Seed or extend the tree from the template spreadsheet. */
export async function ImportView({ initPageResult, params, searchParams, user }: AdminViewServerProps) {
  const { req } = initPageResult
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
  if (!isAdmin(user)) return template(<p>Only admins can import.</p>)

  const imports = await recentImports(req.payload)
  const done = typeof searchParams?.done === 'string' ? searchParams.done : undefined
  const error = typeof searchParams?.error === 'string' ? searchParams.error : undefined

  return template(
    <>
      <h1>Import from a spreadsheet</h1>
      <p>
        Fill in the template in Google Sheets, then use File → Download → CSV for each tab:{' '}
        <a href="/templates/people.csv" download>
          people.csv
        </a>{' '}
        and{' '}
        <a href="/templates/partnerships.csv" download>
          partnerships.csv
        </a>
        . Keys only need to be unique within the sheet. Check first; imports go live straight away
        and can be undone below.
      </p>
      {done && <p>{done}</p>}
      {error && <p style={{ color: 'var(--theme-error-500)' }}>{error}</p>}
      <ImportForm />

      {imports.length > 0 && (
        <>
          <h2 style={{ marginTop: 32 }}>Past imports</h2>
          <ul>
            {imports.map((i) => (
              <li key={i.changeSet}>
                {formatDateTime(i.createdAt)} — {i.people} people{' '}
                <form action={undoImportAction} style={{ display: 'inline' }}>
                  <input type="hidden" name="changeSet" value={i.changeSet} />
                  <button type="submit">Undo</button>
                </form>
              </li>
            ))}
          </ul>
        </>
      )}
    </>,
  )
}
