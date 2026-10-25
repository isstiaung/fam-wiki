'use client'

import { Command } from 'cmdk'
import { Menu, Search, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation.js'
import React, { useCallback, useEffect, useState } from 'react'

import type { DirectoryPerson } from '../directory.json/route'

export function BrandMark() {
  // Three generations joined: the mark of a family, not a corporate logo.
  return (
    <svg className="brand-mark" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="6" r="4" fill="#2756c5" />
      <circle cx="6.5" cy="21" r="4" fill="#1c2024" />
      <circle cx="21.5" cy="21" r="4" fill="#f4b400" />
      <path d="M14 10v4M14 14l-7.5 3M14 14l7.5 3" stroke="#1c2024" strokeWidth="1.6" fill="none" />
    </svg>
  )
}

function Brand() {
  return (
    <Link className="brand" href="/">
      <BrandMark />
      Family Wiki
    </Link>
  )
}

/**
 * The sidebar frame: the drawer on phones and the ⌘K quick search. The nav
 * itself is rendered on the server and passed in.
 */
export function AppFrame({ nav, children }: { nav: React.ReactNode; children: React.ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="app">
      <aside className="sidebar" data-open={menuOpen} aria-label="Site">
        <Brand />
        <button type="button" className="search-launch" onClick={() => setSearchOpen(true)}>
          <Search size={16} aria-hidden="true" />
          Search the family
          <kbd>⌘K</kbd>
        </button>
        {nav}
      </aside>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />}

      <div className="main">
        <header className="mobile-bar">
          <button
            type="button"
            className="icon-button"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <Brand />
          <button type="button" className="icon-button" aria-label="Search" onClick={() => setSearchOpen(true)}>
            <Search size={20} />
          </button>
        </header>
        {children}
      </div>

      <QuickSearch open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  )
}

let directory: Promise<DirectoryPerson[]> | undefined
const loadDirectory = () =>
  (directory ??= fetch('/directory.json')
    .then((r) => (r.ok ? (r.json() as Promise<{ people: DirectoryPerson[] }>) : { people: [] as DirectoryPerson[] }))
    .then((d) => d.people)
    .catch((): DirectoryPerson[] => {
      directory = undefined
      return []
    }))

function QuickSearch({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const [people, setPeople] = useState<DirectoryPerson[]>([])
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (open) loadDirectory().then(setPeople)
  }, [open])

  const go = useCallback(
    (href: string) => {
      onOpenChange(false)
      setQuery('')
      router.push(href)
    },
    [onOpenChange, router],
  )

  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Search the family"
      overlayClassName="palette-overlay"
      contentClassName="palette"
    >
      <Command.Input value={query} onValueChange={setQuery} placeholder="Find a person, or search everything…" />
      <Command.List>
        <Command.Empty>No one by that name.</Command.Empty>
        {query.trim().length >= 2 && (
          <Command.Item value={`search ${query}`} onSelect={() => go(`/search?q=${encodeURIComponent(query)}`)}>
            <Search size={16} aria-hidden="true" />
            Search stories and files for “{query}”
          </Command.Item>
        )}
        <Command.Group heading="People">
          {people.map((p) => (
            <Command.Item
              key={p.slug}
              value={`${p.name} ${p.nicknames.join(' ')} ${p.label ?? ''}`}
              onSelect={() => go(`/p/${p.slug}`)}
            >
              <span>{p.name}</span>
              {p.nicknames.length > 0 && <span className="muted small">{p.nicknames.join(', ')}</span>}
              <span className="item-meta">{p.label ?? p.lifespan}</span>
            </Command.Item>
          ))}
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  )
}
