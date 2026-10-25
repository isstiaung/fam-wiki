import Link from 'next/link'
import React from 'react'

import type { KinshipLabel, KinshipResult } from '@/lib/family/kinship'
import { LANGUAGE_NAMES, LANGUAGES, type Language } from '@/lib/family/kinship/terms'
import { formatLifespan } from '@/lib/family/format'
import type { PersonSummary } from '@/lib/family/load'
import { signOut } from './login/actions'


/** The same page in another kinship language, keeping the rest of the URL. */
function withLanguage(path: string, lang: Language) {
  const url = new URL(path, 'http://x')
  url.searchParams.set('lang', lang)
  return url.pathname + url.search
}

/** `path` is the current path with its query (see currentPath). */
export function TopBar({ language, path }: { language: Language; path: string }) {
  return (
    <header className="topbar">
      <Link className="brand" href="/">
        Family Wiki
      </Link>
      <nav className="nav-links">
        <Link href="/search">Search</Link>
        <Link href="/tree">Tree</Link>
        <Link href="/add">Add</Link>
        <Link href="/me">My submissions</Link>
      </nav>
      <nav className="lang-switch" aria-label="Kinship language">
        {LANGUAGES.map((lang) => (
          <a key={lang} href={withLanguage(path, lang)} aria-current={lang === language}>
            {LANGUAGE_NAMES[lang]}
          </a>
        ))}
      </nav>
      <form action={signOut}>
        <button type="submit" className="link-button">
          Sign out
        </button>
      </form>
    </header>
  )
}

/** A success message, or an error passed back from a server action via `?error=`. */
export function Notice({ message, error }: { message?: string; error?: string | string[] }) {
  const text = typeof error === 'string' ? error : message
  if (!text) return null
  return <p className={`notice${typeof error === 'string' ? ' error' : ''}`}>{text}</p>
}

/** "Periyappa" or "பெரியப்பா (Periyappa)". */
export function termText(label: KinshipLabel): string {
  return label.latin ? `${label.native} (${label.latin})` : label.native
}

export function KinshipBadge({ result, showKey = false }: { result: KinshipResult; showKey?: boolean }) {
  if (result.self) return <div className="kinship">This is you</div>
  if (!result.primary) return null
  return (
    <div className="kinship">
      <span className="kinship-term">
        Your {result.primary.native}
        {result.primary.latin && <small>{result.primary.latin}</small>}
      </span>
      {/* Admins can override any term in Admin → Kinship terms using this key. */}
      {showKey && <span className="kinship-also">Term key: {result.primary.key}</span>}
      {result.also.length > 0 && (
        <span className="kinship-also">Also your {result.also.map(termText).join(', ')}</span>
      )}
    </div>
  )
}

export function PersonList({
  people,
  labels,
  language,
}: {
  people: PersonSummary[]
  labels: Map<string, KinshipResult>
  language: Language
}) {
  return (
    <ul className="people">
      {people.map((p) => {
        const label = labels.get(p.id)
        const lifespan = formatLifespan(p.birth, p.death, p.isLiving)
        return (
          <li key={p.id}>
            <Link href={`/p/${p.slug}?lang=${language}`}>
              <span>
                <span className="person-name">{p.displayName}</span>
                {(p.nicknames.length > 0 || lifespan) && (
                  <span className="person-meta">
                    {' · '}
                    {[p.nicknames.join(', '), lifespan].filter(Boolean).join(' · ')}
                  </span>
                )}
              </span>
              <span className="person-label">
                {label?.self ? 'you' : label?.primary ? label.primary.native : ''}
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
