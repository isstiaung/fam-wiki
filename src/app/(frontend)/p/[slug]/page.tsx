import Link from 'next/link'
import React from 'react'

import { categoriesFor } from '@/lib/categories'
import { loadPersonContent } from '@/lib/content'
import { headings, linkedSlugs, makeResolver, resolveWikiLinks, type EditorState } from '@/lib/wikiLinks'
import { Notice } from '../../components'
import { Shell } from '../../shell/Shell'
import { ArticleBody } from './ArticleBody'
import { loadPersonPage } from './data'
import { Infobox } from './Infobox'
import { PersonHeader } from './PersonHeader'
import { Timeline } from './sections'

const SUBMITTED: Record<string, string> = {
  entry: 'Thanks! Your post will appear for everyone once an admin approves it.',
  article: 'Thanks! Your edit will go live once an admin approves it.',
  details: 'Thanks! Your changes will go live once an admin approves them.',
  person: 'Thanks! The new relative will appear once an admin approves it.',
}

export async function generateMetadata({ params }: PageProps<'/p/[slug]'>) {
  const { slug } = await params
  // The slug starts with the name; the page itself checks access.
  return { title: decodeURIComponent(slug).replace(/-[a-z0-9]{4}$/, '').replace(/-/g, ' ') }
}

export default async function PersonPage({ params, searchParams }: PageProps<'/p/[slug]'>) {
  const { slug } = await params
  const query = await searchParams
  const data = await loadPersonPage(slug, query)
  const { viewer, person, index, base, here } = data

  const resolve = makeResolver([...index.values()])
  const [content, details, articles] = await Promise.all([
    loadPersonContent(viewer, person.id),
    viewer.payload.findByID({ collection: 'people', id: person.id, depth: 0 }),
    viewer.payload.find({
      collection: 'articles',
      where: { _status: { equals: 'published' } },
      pagination: false,
      depth: 0,
      select: { person: true, body: true },
    }),
  ])

  const article = content.article ? resolveWikiLinks(content.article as unknown as EditorState, resolve) : null
  const contents = [
    ...headings(article).filter((h) => h.level <= 2),
    ...(content.memories.length ? [{ id: 'memories', text: 'Memories', level: 2 }] : []),
    ...(content.news.length ? [{ id: 'news', text: 'News', level: 2 }] : []),
  ]
  const linksHere = articles.docs
    .filter((a) => String(a.person) !== person.id && linkedSlugs(a.body as EditorState, resolve).has(person.slug))
    .map((a) => index.get(String(a.person)))
    .filter((p) => p !== undefined)
  const categories = categoriesFor({ nativePlace: details.nativePlace, birth: person.birth, isLiving: person.isLiving })
  const submitted = typeof query.submitted === 'string' ? SUBMITTED[query.submitted] : undefined

  return (
    <Shell viewer={viewer} path={here}>
      <Notice message={submitted} error={query.error} />
      <PersonHeader data={data} tab="article" />

      <div className="article-layout">
        <div>
          {contents.length > 1 && (
            <nav className="toc" aria-label="Contents">
              <div className="toc-title">Contents</div>
              <ol>
                {contents.map((h) => (
                  <li key={h.id}>
                    <a href={`#${h.id}`}>{h.text}</a>
                  </li>
                ))}
              </ol>
            </nav>
          )}

          {article ? (
            <ArticleBody state={article} />
          ) : (
            <p className="empty">
              Nobody has written about {person.displayName} yet.{' '}
              <Link href={`${base}/edit`}>Start their article</Link>. Even a few lines help.
            </p>
          )}

          <section>
            <h2 className="section-title" id="memories">
              Memories
            </h2>
            {content.memories.length ? (
              <Timeline entries={content.memories} back={base} />
            ) : (
              <p className="empty">
                No memories yet. <Link href={`/add?person=${person.id}`}>Share one</Link>, or a voice note
                someone sent you on WhatsApp.
              </p>
            )}
          </section>

          {content.news.length > 0 && (
            <section>
              <h2 className="section-title" id="news">
                News
              </h2>
              <Timeline entries={content.news} back={base} />
            </section>
          )}

          <footer className="categories" aria-label="Categories">
            <span className="muted">Categories:</span>
            {categories.map((c) => (
              <Link key={c.slug} href={`/category/${c.slug}`}>
                {c.title}
              </Link>
            ))}
          </footer>
          {linksHere.length > 0 && (
            <p className="small muted" style={{ marginTop: 10 }}>
              Mentioned in the articles about{' '}
              {linksHere.map((p, i) => (
                <React.Fragment key={p.id}>
                  {i > 0 && (i === linksHere.length - 1 ? ' and ' : ', ')}
                  <Link href={`/p/${p.slug}`}>{p.displayName}</Link>
                </React.Fragment>
              ))}
              .
            </p>
          )}
        </div>

        <Infobox data={data} details={details} />
      </div>
    </Shell>
  )
}
