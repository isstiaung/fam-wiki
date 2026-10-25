import {
  ClipboardCheck,
  History,
  Home,
  LogOut,
  Network,
  PenLine,
  Settings,
  Shuffle,
  UserCircle,
  UserPlus,
  Users,
} from 'lucide-react'
import Link from 'next/link'
import React from 'react'

import { LANGUAGE_NAMES, LANGUAGES, type Language } from '@/lib/family/kinship/terms'
import type { Viewer } from '@/lib/viewer'
import { signOut } from '../login/actions'
import { AppFrame } from './AppFrame'

export type NavKey = 'home' | 'people' | 'tree' | 'recent' | 'add' | 'new-person' | 'me' | 'search'

/** The same page in another kinship language, keeping the rest of the URL. */
function withLanguage(path: string, lang: Language) {
  const url = new URL(path, 'http://x')
  url.searchParams.set('lang', lang)
  return url.pathname + url.search
}

function NavLink({ href, icon, label, current }: { href: string; icon: React.ReactNode; label: string; current?: boolean }) {
  return (
    <Link href={href} aria-current={current ? 'page' : undefined} prefetch={false}>
      {icon}
      {label}
    </Link>
  )
}

/**
 * Every signed-in page sits in this shell: sidebar navigation, quick search,
 * the relationship-language switcher and sign out. `path` is the current
 * path with its query (see currentPath), so switching language stays put.
 */
export function Shell({
  viewer,
  path,
  active,
  narrow = false,
  children,
}: {
  viewer: Viewer
  path: string
  active?: NavKey
  narrow?: boolean
  children: React.ReactNode
}) {
  const nav = (
    <>
      <nav className="nav" aria-label="Browse">
        <NavLink href="/" icon={<Home />} label="Main page" current={active === 'home'} />
        <NavLink href="/people" icon={<Users />} label="Everyone" current={active === 'people'} />
        <NavLink href="/tree" icon={<Network />} label="Family tree" current={active === 'tree'} />
        <NavLink href="/recent" icon={<History />} label="Recent changes" current={active === 'recent'} />
        <NavLink href="/random" icon={<Shuffle />} label="Random person" />
      </nav>
      <nav className="nav" aria-label="Contribute">
        <div className="nav-title">Contribute</div>
        <NavLink href="/add" icon={<PenLine />} label="Share a memory" current={active === 'add'} />
        <NavLink href="/people/new" icon={<UserPlus />} label="Add someone" current={active === 'new-person'} />
      </nav>
      {viewer.role === 'admin' && (
        <nav className="nav" aria-label="Admin">
          <div className="nav-title">Admin</div>
          <NavLink href="/admin/review" icon={<ClipboardCheck />} label="Review queue" />
          <NavLink href="/admin" icon={<Settings />} label="Admin panel" />
        </nav>
      )}
      <div className="sidebar-foot">
        <div>
          <div className="nav-title">Relationship names in</div>
          <div className="languages">
            {LANGUAGES.map((lang) => (
              <a key={lang} href={withLanguage(path, lang)} aria-current={lang === viewer.language}>
                {LANGUAGE_NAMES[lang]}
              </a>
            ))}
          </div>
        </div>
        <nav className="nav" aria-label="Account">
          <NavLink href="/me" icon={<UserCircle />} label={viewer.user.name || 'Your account'} current={active === 'me'} />
          <form action={signOut}>
            <button type="submit">
              <LogOut aria-hidden="true" />
              Sign out
            </button>
          </form>
        </nav>
      </div>
    </>
  )

  return (
    <AppFrame nav={nav}>
      <div className={narrow ? 'page narrow' : 'page'}>{children}</div>
    </AppFrame>
  )
}
