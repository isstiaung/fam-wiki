import {
  ClipboardCheck,
  Eye,
  History,
  ListTodo,
  Home,
  ImagePlus,
  Images,
  LogOut,
  Network,
  PenLine,
  Settings,
  Shuffle,
  Sparkles,
  UserCircle,
  UserPlus,
  Users,
} from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import React from 'react'

import { LANGUAGE_NAMES, LANGUAGES, type Language } from '@/lib/family/kinship/terms'
import { VIEW_ONLY_PARAM } from '@/lib/viewAs'
import type { Viewer } from '@/lib/viewer'
import { signOut } from '../login/actions'
import { startViewingAs, stopViewingAs } from '../viewAsActions'
import { AppFrame } from './AppFrame'

export type NavKey =
  | 'home'
  | 'people'
  | 'photos'
  | 'tree'
  | 'recent'
  | 'add'
  | 'new-person'
  | 'me'
  | 'search'
  | 'missing'
  | 'tell'

/** The same page in another kinship language, keeping the rest of the URL. */
function withLanguage(path: string, lang: Language) {
  const url = new URL(path, 'http://x')
  url.searchParams.set('lang', lang)
  return url.pathname + url.search
}

function NavLink({
  href,
  icon,
  label,
  current,
  title,
}: {
  href: string
  icon: React.ReactNode
  label: string
  current?: boolean
  /** For a label that may be cut short, such as the account's name. */
  title?: string
}) {
  return (
    <Link href={href} aria-current={current ? 'page' : undefined} prefetch={false} title={title}>
      {icon}
      <span className="nav-text">{label}</span>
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
  const t = useTranslations('shell')
  const nav = (
    <>
      <nav className="nav" aria-label={t('browse')}>
        <NavLink href="/" icon={<Home />} label={t('mainPage')} current={active === 'home'} />
        <NavLink href="/people" icon={<Users />} label={t('everyone')} current={active === 'people'} />
        <NavLink href="/photos" icon={<Images />} label={t('photos')} current={active === 'photos'} />
        <NavLink href="/tree" icon={<Network />} label={t('familyTree')} current={active === 'tree'} />
        <NavLink href="/recent" icon={<History />} label={t('recentChanges')} current={active === 'recent'} />
        <NavLink href="/random" icon={<Shuffle />} label={t('randomPerson')} />
      </nav>
      <nav className="nav" aria-label={t('contribute')}>
        <div className="nav-title">{t('contribute')}</div>
        <NavLink href="/add" icon={<PenLine />} label={t('shareMemory')} current={active === 'add'} />
        <NavLink href="/photos/new" icon={<ImagePlus />} label={t('uploadPhotos')} />
        <NavLink href="/people/new" icon={<UserPlus />} label={t('addSomeone')} current={active === 'new-person'} />
        {/* Members get the gentle version: gaps in their own close family. */}
        {viewer.role !== 'admin' && (
          <NavLink href="/missing" icon={<ListTodo />} label={t('helpFillIn')} current={active === 'missing'} />
        )}
      </nav>
      {viewer.role === 'admin' && (
        <nav className="nav" aria-label={t('admin')}>
          <div className="nav-title">{t('admin')}</div>
          <NavLink href="/missing" icon={<ListTodo />} label={t('whatsMissing')} current={active === 'missing'} />
          <NavLink href="/admin/review" icon={<ClipboardCheck />} label={t('reviewQueue')} />
          <NavLink href="/tell" icon={<Sparkles />} label={t('tellTheWiki')} current={active === 'tell'} />
          <NavLink href="/admin" icon={<Settings />} label={t('adminPanel')} />
          <form action={startViewingAs}>
            <input type="hidden" name="back" value={path} />
            <button type="submit">
              <Eye aria-hidden="true" />
              {t('viewAsMember')}
            </button>
          </form>
        </nav>
      )}
      <div className="sidebar-foot">
        <div>
          <div className="nav-title">{t('relationshipNamesIn')}</div>
          <div className="languages">
            {LANGUAGES.map((lang) => (
              <a key={lang} href={withLanguage(path, lang)} aria-current={lang === viewer.language}>
                {LANGUAGE_NAMES[lang]}
              </a>
            ))}
          </div>
        </div>
        <nav className="nav" aria-label={t('account')}>
          <NavLink
            href="/me"
            icon={<UserCircle />}
            label={viewer.user.name || t('yourAccount')}
            title={viewer.user.name || undefined}
            current={active === 'me'}
          />
          <form action={signOut}>
            <button type="submit">
              <LogOut aria-hidden="true" />
              {t('signOut')}
            </button>
          </form>
        </nav>
      </div>
    </>
  )

  return (
    <AppFrame nav={nav}>
      {viewer.viewingAs && <ViewingAsBanner viewingAs={viewer.viewingAs} path={path} />}
      <div className={narrow ? 'page narrow' : 'page'}>{children}</div>
    </AppFrame>
  )
}

/** On every page while an admin views the wiki as a member, with the way back. */
function ViewingAsBanner({ viewingAs, path }: { viewingAs: NonNullable<Viewer['viewingAs']>; path: string }) {
  const t = useTranslations('shell.viewingAs')
  const refused = new URL(path, 'http://x').searchParams.has(VIEW_ONLY_PARAM)
  return (
    <div className="viewing-as" role="status">
      <Eye aria-hidden="true" />
      <div>
        <strong>{viewingAs.name ? t('person', { name: viewingAs.name }) : t('member')}</strong>{' '}
        <span>{t('detail')}</span>
        {refused && <p className="viewing-as-refused">{t('refused')}</p>}
      </div>
      <form action={stopViewingAs}>
        <input type="hidden" name="back" value={path} />
        <button type="submit" className="button">
          {t('back')}
        </button>
      </form>
    </div>
  )
}
