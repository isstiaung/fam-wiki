'use client'

import { usePathname, useSearchParams } from 'next/navigation.js'
import React from 'react'

const track: React.CSSProperties = {
  position: 'fixed',
  left: '50%',
  bottom: 12,
  transform: 'translateX(-50%)',
  zIndex: 2147483000,
  display: 'flex',
  gap: 2,
  padding: 3,
  borderRadius: 999,
  background: '#e5e7eb',
  boxShadow: '0 1px 3px rgba(0, 0, 0, 0.18)',
  font: '500 12px/1 system-ui, -apple-system, sans-serif',
  whiteSpace: 'nowrap',
}

const segment = (active: boolean): React.CSSProperties => ({
  padding: '6px 10px',
  borderRadius: 999,
  color: active ? '#111827' : '#4b5563',
  background: active ? '#fff' : 'transparent',
  boxShadow: active ? '0 1px 2px rgba(0, 0, 0, 0.15)' : 'none',
  textDecoration: 'none',
})

/** The same page on another port: each dev server has its own dataset. */
function samePageOn(port: string) {
  const { protocol, hostname, pathname, search, hash } = window.location
  return `${protocol}//${hostname}:${port}${pathname}${search}${hash}`
}

export function DevDataLinks({
  label,
  options,
  current,
}: {
  label: string
  options: { port: string; label: string }[]
  current: string
}) {
  // In the link itself too, so it works before the page has hydrated (a big page takes a while).
  const pathname = usePathname()
  const search = useSearchParams().toString()
  const path = `${pathname}${search ? `?${search}` : ''}`
  return (
    <nav aria-label={label} style={track} data-dev-data-switch="">
      {options.map((o) => (
        <a
          key={o.port}
          href={`http://localhost:${o.port}${path}`}
          aria-current={o.port === current ? 'true' : undefined}
          style={segment(o.port === current)}
          onClick={(e) => {
            e.preventDefault()
            window.location.href = samePageOn(o.port)
          }}
        >
          {o.label}
        </a>
      ))}
    </nav>
  )
}
