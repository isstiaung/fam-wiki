import type { AdminViewServerProps } from 'payload'

import { DefaultTemplate } from '@payloadcms/next/templates'
import { Gutter } from '@payloadcms/ui'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { isAdmin } from '@/access'
import { formatDateTime } from '@/lib/dates'
import {
  changeTitle,
  collectionLabel,
  groupChanges,
  pendingChanges,
  pendingClaims,
  type PendingChange,
} from '@/lib/moderation'
import {
  approveClaim,
  publishChange,
  publishSet,
  rejectChange,
  rejectClaim,
  rejectSet,
} from './reviewActions'

const cell: React.CSSProperties = {
  padding: '10px 12px',
  borderBottom: '1px solid var(--theme-elevation-100)',
  verticalAlign: 'top',
}

function Hidden({ fields }: { fields: Record<string, string> }) {
  return (
    <>
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </>
  )
}

function Decide({
  publish,
  reject,
  fields,
  all = false,
}: {
  publish: (formData: FormData) => Promise<void>
  reject: (formData: FormData) => Promise<void>
  fields: Record<string, string>
  /** For a whole change set: "Publish all". */
  all?: boolean
}) {
  const t = useTranslations('admin.review')
  return (
    <>
      <form action={publish} style={{ display: 'inline' }}>
        <Hidden fields={fields} />
        <button type="submit">{t(all ? 'publishAll' : 'publish')}</button>
      </form>{' '}
      <form action={reject} style={{ display: 'inline' }}>
        <Hidden fields={fields} />
        <button type="submit">{t(all ? 'rejectAll' : 'reject')}</button>
      </form>
    </>
  )
}

function ChangeRow({ change, grouped }: { change: PendingChange; grouped: boolean }) {
  const t = useTranslations('admin.review')
  const tLib = useTranslations('lib')
  return (
    <tr>
      <td style={cell}>
        <div style={{ opacity: 0.7, fontSize: 12 }}>{collectionLabel(change.collection, tLib)}</div>
        <Link href={`/admin/collections/${change.collection}/${change.id}`}>{changeTitle(change, tLib)}</Link>
      </td>
      <td style={cell}>
        {change.isNew ? (
          t('new')
        ) : (
          <Link href={`/admin/collections/${change.collection}/${change.id}/versions`}>
            {t('editCompare')}
          </Link>
        )}
      </td>
      <td style={cell}>{change.submittedBy?.name ?? '—'}</td>
      <td style={cell}>{formatDateTime(change.updatedAt)}</td>
      <td style={{ ...cell, whiteSpace: 'nowrap' }}>
        {!grouped && (
          <Decide
            publish={publishChange}
            reject={rejectChange}
            fields={{ collection: change.collection, id: change.id }}
          />
        )}
      </td>
    </tr>
  )
}

/** Every change waiting for an admin, oldest first, grouped by submission. */
export async function ReviewQueue({ initPageResult, params, searchParams, user }: AdminViewServerProps) {
  const { req } = initPageResult
  const t = await getTranslations('admin.review')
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

  const [groups, claims] = await Promise.all([
    pendingChanges(req.payload).then(groupChanges),
    pendingClaims(req.payload),
  ])
  const error = typeof searchParams?.error === 'string' ? searchParams.error : undefined
  const done = typeof searchParams?.done === 'string' ? searchParams.done : undefined

  return template(
    <>
      <h1>{t('title')}</h1>
      <p>{t('intro')}</p>
      {error && <p style={{ color: 'var(--theme-error-500)' }}>{t('error', { error })}</p>}
      {done && <p>{t('done', { action: done === 'publish' ? 'publish' : 'reject' })}</p>}

      {claims.length > 0 && (
        <>
          <h2>{t('claimsTitle')}</h2>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {claims.map((c) => (
                <tr key={c.userId}>
                  <td style={cell}>
                    {t.rich('claim', {
                      user: c.userName,
                      person: c.personName,
                      userLink: (chunks) => <Link href={`/admin/collections/users/${c.userId}`}>{chunks}</Link>,
                      personLink: (chunks) => <Link href={`/admin/collections/people/${c.personId}`}>{chunks}</Link>,
                    })}
                  </td>
                  <td style={{ ...cell, whiteSpace: 'nowrap' }}>
                    <Decide publish={approveClaim} reject={rejectClaim} fields={{ user: c.userId }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2>{t('changesTitle')}</h2>
      {groups.length === 0 ? (
        <p>{t('nothingWaiting')}</p>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              {[t('columns.what'), t('columns.change'), t('columns.from'), t('columns.when'), ''].map((h, i) => (
                <th key={i} style={{ ...cell, textAlign: 'left' }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((group) => {
            const changeSet = group.length > 1 ? group[0].changeSet : undefined
            return (
              <tbody
                key={changeSet ?? `${group[0].collection}-${group[0].id}`}
                style={changeSet ? { outline: '1px solid var(--theme-elevation-150)' } : undefined}
              >
                {changeSet && (
                  <tr>
                    <td style={{ ...cell, fontWeight: 600 }} colSpan={4}>
                      {t('submittedTogether', { count: group.length })}
                    </td>
                    <td style={{ ...cell, whiteSpace: 'nowrap' }}>
                      <Decide publish={publishSet} reject={rejectSet} fields={{ changeSet }} all />
                    </td>
                  </tr>
                )}
                {group.map((c) => (
                  <ChangeRow key={`${c.collection}-${c.id}`} change={c} grouped={Boolean(changeSet)} />
                ))}
              </tbody>
            )
          })}
        </table>
      )}
    </>,
  )
}
