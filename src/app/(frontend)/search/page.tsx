import Link from 'next/link'
import React from 'react'

import { formatFuzzyDate } from '@/lib/family/format'
import { search } from '@/lib/search'
import { currentPath, requireViewer } from '@/lib/viewer'
import { TopBar } from '../components'

const KIND: Record<string, string> = {
  memory: 'Memory',
  news: 'News',
  article: 'Article',
  file: 'In a file',
}

export default async function SearchPage({ searchParams }: PageProps<'/search'>) {
  const query = await searchParams
  const viewer = await requireViewer(currentPath('/search', query))
  const q = typeof query.q === 'string' ? query.q : ''
  const results = await search(viewer.payload, q)

  return (
    <>
      <TopBar language={viewer.language} path={currentPath('/search', query)} />
      <h1>Search</h1>
      <form action="/search" className="search-form">
        <input name="q" defaultValue={q} placeholder="A name, nickname, place or story" autoFocus />
        <button type="submit">Search</button>
      </form>

      {results.query.length >= 2 && (
        <>
          <h2>People ({results.people.length})</h2>
          {results.people.length === 0 ? (
            <p className="muted">Nobody by that name.</p>
          ) : (
            <ul className="people">
              {results.people.map((p) => (
                <li key={p.id}>
                  <Link href={`/p/${p.slug}`}>
                    <span>
                      <span className="person-name">{p.displayName}</span>
                      <span className="person-meta">
                        {[p.nicknames.join(', '), formatFuzzyDate(p.birth) && `b. ${formatFuzzyDate(p.birth)}`]
                          .filter(Boolean)
                          .map((t) => ` · ${t}`)
                          .join('')}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          <h2>Stories and files ({results.text.length})</h2>
          {results.text.length === 0 ? (
            <p className="muted">No stories mention that.</p>
          ) : (
            <ul className="search-hits">
              {results.text.map((hit, i) => (
                <li key={i}>
                  <p className="muted">
                    {KIND[hit.kind]} · {hit.title}
                  </p>
                  <p>{hit.snippet}</p>
                  <p>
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
    </>
  )
}
