'use client'

import { Search } from 'lucide-react'
import { useTranslations } from 'next-intl'
import React from 'react'

import { loadDirectory } from './shell/AppFrame'

/** Looks like a search box; opens the ⌘K quick search. */
export function HomeSearch() {
  const t = useTranslations('home')
  const open = () =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, ctrlKey: true }))
  return (
    <button
      type="button"
      className="search-launch home-search"
      onPointerEnter={loadDirectory}
      onPointerDown={loadDirectory}
      onFocus={loadDirectory}
      onClick={open}
    >
      <Search size={18} aria-hidden="true" />
      {t('searchLaunch')}
      {/* eslint-disable-next-line i18next/no-literal-string -- a key combination, not words */}
      <kbd>⌘K</kbd>
    </button>
  )
}
