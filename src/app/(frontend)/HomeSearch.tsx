'use client'

import { Search } from 'lucide-react'
import React from 'react'

/** Looks like a search box; opens the ⌘K quick search. */
export function HomeSearch() {
  const open = () =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, ctrlKey: true }))
  return (
    <button type="button" className="search-launch home-search" onClick={open}>
      <Search size={18} aria-hidden="true" />
      Find anyone by name or nickname
      <kbd>⌘K</kbd>
    </button>
  )
}
