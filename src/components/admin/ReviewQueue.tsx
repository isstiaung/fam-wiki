import type { AdminViewServerProps } from 'payload'

import { DefaultTemplate } from '@payloadcms/next/templates'
import { Banner, Button, Gutter } from '@payloadcms/ui'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { isAdmin } from '@/access'
import { formatDateTime } from '@/lib/dates'
import {
  changeSetStamp,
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
    <div className="fw-decide">
      <form action={publish}>
        <Hidden fields={fields} />
        <Button type="submit" buttonStyle="primary" size="small" margin={false}>
          {t(all ? 'publishAll' : 'publish')}
        </Button>
      </form>
      <form action={reject}>
        <Hidden fields={fields} />
        <Button type="submit" buttonStyle="secondary" size="small" margin={false}>
          {t(all ? 'rejectAll' : 'reject')}
        </Button>
      </form>
    </div>
  )
}

function ChangeRow({ change, grouped }: { change: PendingChange; grouped: boolean }) {
  const t = useTranslations('admin.review')
  const tLib = useTranslations('lib')
  return (
    <tr>
      <td>
        <div className="fw-kind">{collectionLabel(change.collection, tLib)}</div>
        <Link href={`/admin/collections/${change.collection}/${change.id}`}>{changeTitle(change, tLib)}</Link>
        {change.photo && !grouped && (
          <div>
            <Link href={`/photos/tag?photo=${change.id}`}>{t('lookAtPhoto')}</Link>
          </div>
        )}
      </td>
      <td>
        {change.isNew ? (
          <span className="fw-tag">{t('new')}</span>
        ) : (
          <Link href={`/admin/collections/${change.collection}/${change.id}/versions`}>
            {t('editCompare')}
          </Link>
        )}
      </td>
      <td>
        <span className="fw-from">{change.submittedBy?.name ?? '—'}</span>
      </td>
      <td className="fw-when">{formatDateTime(change.updatedAt)}</td>
      <td className="fw-actions">
        {!grouped && (
          <Decide
            publish={publishChange}
            reject={rejectChange}
            fields={{ collection: change.collection, id: change.id, seen: change.updatedAt }}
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
      <Gutter className="fw-admin">{children}</Gutter>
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
      <p className="fw-lede">{t('intro')}</p>
      {/* Room for the message is kept, so it arriving after a click doesn't move the rows. */}
      <div className="fw-flash">
        {error && <Banner type="error">{t('error', { error })}</Banner>}
        {done && <Banner type="success">{t('done', { action: done === 'publish' ? 'publish' : 'reject' })}</Banner>}
      </div>

      {claims.length > 0 && (
        <>
          <h2>{t('claimsTitle')}</h2>
          <table className="fw-table">
            <tbody>
              {claims.map((c) => (
                <tr key={c.userId}>
                  <td>
                    {t.rich('claim', {
                      user: c.userName,
                      person: c.personName,
                      userLink: (chunks) => <Link href={`/admin/collections/users/${c.userId}`}>{chunks}</Link>,
                      personLink: (chunks) => <Link href={`/admin/collections/people/${c.personId}`}>{chunks}</Link>,
                    })}
                  </td>
                  <td className="fw-actions">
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
        <p className="fw-empty">{t('nothingWaiting')}</p>
      ) : (
        <table className="fw-table">
          <thead>
            <tr>
              {[t('columns.what'), t('columns.change'), t('columns.from'), t('columns.when'), ''].map((h, i) => (
                <th key={i}>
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
                className={changeSet ? 'fw-set' : undefined}
              >
                {changeSet && (
                  <tr>
                    <td className="fw-set-title" colSpan={4}>
                      {t('submittedTogether', { count: group.length })}
                      {group.every((c) => c.photo) && (
                        <>
                          {' · '}
                          <Link href={`/photos/tag?set=${encodeURIComponent(changeSet)}`}>
                            {t('lookAtPhotos', { count: group.length })}
                          </Link>
                        </>
                      )}
                    </td>
                    <td className="fw-actions">
                      <Decide publish={publishSet} reject={rejectSet} fields={{ changeSet, seen: changeSetStamp(group) }} all />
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
