'use client'

import { Command } from 'cmdk'
import { Menu, Search, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation.js'
import { useTranslations } from 'next-intl'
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
  const t = useTranslations('shell')
  return (
    <Link className="brand" href="/">
      <BrandMark />
      {t('siteName')}
    </Link>
  )
}

/**
 * The sidebar frame: the drawer on phones and the ⌘K quick search. The nav
 * itself is rendered on the server and passed in.
 */
export function AppFrame({ nav, children }: { nav: React.ReactNode; children: React.ReactNode }) {
  const t = useTranslations('shell')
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

  // Escape closes the phone menu, as it would any drawer.
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])

  return (
    <div className="app">
      {/* A form in the menu (e.g. View as a member) may come back to this same page: close it. */}
      <aside className="sidebar" data-open={menuOpen} aria-label={t('site')} onSubmit={() => setMenuOpen(false)}>
        <Brand />
        <button
          type="button"
          className="search-launch"
          onPointerEnter={loadDirectory}
          onFocus={loadDirectory}
          onClick={() => setSearchOpen(true)}
        >
          <Search size={16} aria-hidden="true" />
          {t('searchTheFamily')}
          {/* eslint-disable-next-line i18next/no-literal-string -- a key combination, not words */}
          <kbd>⌘K</kbd>
        </button>
        {nav}
      </aside>
      {/* Always there, so it can fade out with the menu as well as in (styles.css). */}
      <div className="scrim" data-open={menuOpen} onClick={() => setMenuOpen(false)} aria-hidden="true" />

      <div className="main">
        <header className="mobile-bar">
          <button
            type="button"
            className="icon-button"
            aria-label={menuOpen ? t('closeMenu') : t('openMenu')}
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <Brand />
          <button
            type="button"
            className="icon-button"
            aria-label={t('search')}
            onPointerDown={loadDirectory}
            onClick={() => setSearchOpen(true)}
          >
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
/** The names for quick search; also called on hover or focus of a search button, to have them ready. */
export const loadDirectory = () =>
  (directory ??= fetch('/directory.json')
    .then((r) => (r.ok ? (r.json() as Promise<{ people: DirectoryPerson[] }>) : { people: [] as DirectoryPerson[] }))
    .then((d) => d.people)
    .catch((): DirectoryPerson[] => {
      directory = undefined
      return []
    }))

function QuickSearch({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('shell')
  const router = useRouter()
  // Undefined until the directory arrives: "No one by that name" only once it has.
  const [people, setPeople] = useState<DirectoryPerson[]>()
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
      label={t('searchTheFamily')}
      overlayClassName="palette-overlay"
      contentClassName="palette"
    >
      {/* Names: no autocorrect or capitals from a phone keyboard; return opens the highlighted one. */}
      <Command.Input
        value={query}
        onValueChange={setQuery}
        placeholder={t('quickSearchPlaceholder')}
        enterKeyHint="go"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
      />
      {/* Full height while the names load, so the list doesn't jump open when they arrive. */}
      <Command.List data-loading={people ? undefined : ''}>
        {people && <Command.Empty>{t('noOneByThatName')}</Command.Empty>}
        {query.trim().length >= 2 && (
          <Command.Item value={`search ${query}`} onSelect={() => go(`/search?q=${encodeURIComponent(query)}`)}>
            <Search size={16} aria-hidden="true" />
            {t('searchEverything', { query })}
          </Command.Item>
        )}
        {/* The loading line stands where the names will be, and gives way to them. */}
        {!people && <Command.Loading label={t('loadingPeople')}>{t('loadingPeople')}</Command.Loading>}
        {people && (
          <Command.Group heading={t('people')}>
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
        )}
      </Command.List>
    </Command.Dialog>
  )
}
