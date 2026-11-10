import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

const style = { display: 'block', padding: '8px 0', fontWeight: 600 }

/** Links to the custom admin views (review queue, import, backup & restore) and Tell the wiki. */
export async function AdminNavLinks() {
  const t = await getTranslations('admin.nav')
  return (
    <>
      <Link href="/admin/review" style={style}>
        {t('reviewQueue')}
      </Link>
      <Link href="/admin/import" style={style}>
        {t('importSpreadsheet')}
      </Link>
      <Link href="/tell" style={style}>
        {t('tellTheWiki')}
      </Link>
      <Link href="/admin/backup" style={style}>
        {t('backup')}
      </Link>
    </>
  )
}
