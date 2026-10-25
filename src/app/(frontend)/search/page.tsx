import Link from 'next/link'
import React from 'react'

import { formatFuzzyDate } from '@/lib/family/format'
import { search } from '@/lib/search'
import { currentPath, requireViewer } from '@/lib/viewer'
import { Avatar } from '../components'
import { Shell } from '../shell/Shell'

export const metadata = { title: 'Search' }

const KIND: Record<string, string> = {
  memory: 'Memory',
  news: 'News',
  article: 'Article',
  file: 'In a file',
}

export default async function SearchPage({ searchParams }: PageProps<'/search'>) {
  const query = await searchParams
  const path = currentPath('/search', query)
  const viewer = await requireViewer(path, typeof query.lang === 'string' ? query.lang : undefined)
  const q = typeof query.q === 'string' ? query.q : ''
  const results = await search(viewer.payload, q)

  return (
    <Shell viewer={viewer} path={path} active="search" narrow>
      <h1 className="page-title">Search</h1>
      <p className="lede">Names and nicknames, stories, articles, and text read from photos and documents.</p>
      <form action="/search" className="search-form" role="search">
        <input
          name="q"
          defaultValue={q}
          placeholder="A name, nickname, place or story"
          aria-label="Search the family"
          autoFocus
        />
        <button type="submit" className="button">
          Search
        </button>
      </form>
      {q.trim().length === 1 && <p className="muted small">Type at least two letters.</p>}

      {results.query.length >= 2 && (
        <>
          <h2 className="section-title">People ({results.people.length})</h2>
          {results.people.length === 0 ? (
            <p className="muted">Nobody by that name.</p>
          ) : (
            <ul className="people">
              {results.people.map((p) => {
                const born = formatFuzzyDate(p.birth)
                const meta = [p.nicknames.join(', '), born && `born ${born}`].filter(Boolean)
                return (
                  <li key={p.id}>
                    <Link href={`/p/${p.slug}`}>
                      <Avatar name={p.displayName} size="small" />
                      <span>
                        <span className="person-name">{p.displayName}</span>
                        {meta.length > 0 && <span className="person-meta"> {meta.join(', ')}</span>}
                      </span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}

          <h2 className="section-title">Stories and files ({results.text.length})</h2>
          {results.text.length === 0 ? (
            <p className="muted">No stories mention that.</p>
          ) : (
            <ul className="search-hits">
              {results.text.map((hit, i) => (
                <li key={i}>
                  <p className="muted small">
                    {KIND[hit.kind]}: {hit.title}
                  </p>
                  <p>{hit.snippet}</p>
                  <p className="small">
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
