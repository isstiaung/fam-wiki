import Link from 'next/link'
import React from 'react'

const style = { display: 'block', padding: '8px 0', fontWeight: 600 }

/** Links to the custom admin views (review queue, spreadsheet import). */
export function AdminNavLinks() {
  return (
    <>
      <Link href="/admin/review" style={style}>
        Review queue
      </Link>
      <Link href="/admin/import" style={style}>
        Import spreadsheet
      </Link>
    </>
  )
}
