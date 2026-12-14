import type { Metadata } from 'next'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import React from 'react'

import { formatFuzzyDate } from '@/lib/family/format'
import { search } from '@/lib/search'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Avatar } from '../components'
import { Shell } from '../shell/Shell'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('browse')
  return { title: t('search.title') }
}

export default async function SearchPage({ searchParams }: PageProps<'/search'>) {
  const query = await searchParams
  const path = currentPath('/search', query)
  const viewer = await requireViewer(path, typeof query.lang === 'string' ? query.lang : undefined)
  const q = typeof query.q === 'string' ? query.q : ''
  const results = await search(viewer.payload, q)
  const t = await getTranslations('browse.search')
  const tLib = await getTranslations('lib')

  return (
    <Shell viewer={viewer} path={path} active="search" narrow>
      <h1 className="page-title">{t('title')}</h1>
      <p className="lede">{t('lede')}</p>
      <form action="/search" className="search-form" role="search">
        <input
          name="q"
          type="search"
          // The phone keyboard's return key says Search; names aren't "corrected".
          enterKeyHint="search"
          autoCorrect="off"
          defaultValue={q}
          placeholder={t('placeholder')}
          aria-label={t('label')}
          autoFocus
        />
        <button type="submit" className="button">
          {t('submit')}
        </button>
      </form>
      {q.trim().length === 1 && <p className="muted small">{t('tooShort')}</p>}

      {results.query.length >= 2 && (
        <>
          <h2 className="section-title">{t('people', { count: results.people.length })}</h2>
          {results.people.length === 0 ? (
            <p className="muted">{t('nobody')}</p>
          ) : (
            <ul className="people">
              {results.people.map((p) => {
                const born = formatFuzzyDate(p.birth, tLib)
                const meta = [p.nicknames.join(', '), born && t('born', { date: born })].filter(Boolean)
                return (
                  <li key={p.id}>
                    <Link href={`/p/${p.slug}`}>
                      <Avatar name={p.displayName} size="small" />
                      <span className="person-text">
                        <span className="person-name">{p.displayName}</span>
                        {meta.length > 0 && <span className="person-meta"> {meta.join(', ')}</span>}
                      </span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}

          <h2 className="section-title">{t('stories', { count: results.text.length })}</h2>
          {results.text.length === 0 ? (
            <p className="muted">{t('noStories')}</p>
          ) : (
            <ul className="search-hits">
              {results.text.map((hit, i) => (
                <li key={i}>
                  <p className="muted small">{t('hitSource', { kind: hit.kind, title: hit.title })}</p>
                  <p>{hit.snippet}</p>
                  <p className="small">
                    {hit.href && (
                      <>
                        <Link href={hit.href}>{t('openPhoto')}</Link>
                        {hit.people.length > 0 && ' · '}
                      </>
                    )}
                    {hit.people.map((p, j) => (
                      <React.Fragment key={p.slug}>
                        {j > 0 && ', '}
                        <Link href={`/p/${p.slug}${hit.anchor ? `#${hit.anchor}` : ''}`}>{p.name}</Link>
                      </React.Fragment>
                    ))}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Shell>
  )
}
