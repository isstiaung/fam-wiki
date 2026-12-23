import type { AdminViewServerProps } from 'payload'

import { DefaultTemplate } from '@payloadcms/next/templates'
import { Banner, Button, Gutter } from '@payloadcms/ui'
import Link from 'next/link'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages, getTranslations } from 'next-intl/server'
import React from 'react'

import { isAdmin } from '@/access'
import { existingContent, restoreMarker, restoreStatus } from '@/lib/backup/restore'
import { mediaBucket } from '@/payload.config'
import { RestoreForm } from './RestoreForm'

/** Download a full backup or a GEDCOM file, and restore a backup into an empty site. */
export async function BackupView({ initPageResult, params, searchParams, user }: AdminViewServerProps) {
  const { req } = initPageResult
  const t = await getTranslations('admin.backup')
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

  const existing = await existingContent(req.payload)
  const blocked = Object.keys(existing).length > 0
  // Where the last restore stands (RESTORE in src/lib/backup/restore.ts): still running somewhere
  // (wait), or stopped part-way with content here that it left (clear it). A finished one is just content.
  const marker = await restoreMarker(mediaBucket)
  const status = restoreStatus(marker)
  const running = status === 'running' && marker ? { startedAt: marker.startedAt, heartbeatAt: marker.heartbeatAt } : undefined
  const unfinished = blocked && status === 'stopped' ? marker?.startedAt : undefined
  const { admin, lib } = await getMessages()

  return template(
    <>
      <h1>{t('title')}</h1>
      <p className="fw-lede">{t('intro')}</p>

      <section className="fw-panel">
        <h2>{t('backupTitle')}</h2>
        <p className="fw-lede">{t('backupText')}</p>
        <Button el="anchor" url="/backup/download" buttonStyle="primary" margin={false}>
          {t('download')}
        </Button>
        <p className="fw-kind fw-note">{t.rich('backupCli', { code: (chunks) => <code>{chunks}</code> })}</p>
        <p className="fw-kind fw-note">{t('backupPrivate')}</p>
      </section>

      <section className="fw-panel">
        <h2>{t('gedcomTitle')}</h2>
        <p className="fw-lede">
          {t.rich('gedcomText', { link: (chunks) => <Link href="/admin/import#gedcom">{chunks}</Link> })}
        </p>
        <div className="fw-decide fw-wrap">
          <Button el="anchor" url="/export/gedcom" buttonStyle="secondary" margin={false}>
            {t('gedcomDownload')}
          </Button>
          <Button el="anchor" url="/export/gedcom?living=1" buttonStyle="secondary" margin={false}>
            {t('gedcomDownloadLiving')}
          </Button>
        </div>
      </section>

      <section className="fw-panel">
        <h2>{t('restoreTitle')}</h2>
        <p className="fw-lede">{t.rich('restoreText', { code: (chunks) => <code>{chunks}</code> })}</p>
        {blocked && !unfinished && !running && (
          <Banner type="info">
            {t('notEmpty', {
              list: Object.entries(existing)
                .map(([slug, n]) => `${n} ${slug}`)
                .join(', '),
            })}
          </Banner>
        )}
        {/* Payload's admin layout has no NextIntlClientProvider, so hand the form its strings here. */}
        <NextIntlClientProvider messages={{ admin, lib }}>
          <RestoreForm blocked={blocked} unfinished={unfinished} running={running} />
        </NextIntlClientProvider>
      </section>
    </>,
  )
}
