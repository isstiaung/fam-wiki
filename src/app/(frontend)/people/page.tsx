import Link from 'next/link'
import React from 'react'

import { loadPeopleIndex, type PersonSummary } from '@/lib/family/load'
import { shortLabels, viewerGraph } from '@/lib/labels'
import { currentPath, requireViewer } from '@/lib/viewer'
import { PersonList } from '../components'
import { Shell } from '../shell/Shell'

export const metadata = { title: 'Everyone' }

/** First letter of a name, in whatever script it's written. */
const initial = (name: string) => ([...name.trim()][0] ?? '#').toLocaleUpperCase()

/** Everyone in the tree, A to Z — the wiki's "all pages". */
export default async function EveryonePage({ searchParams }: PageProps<'/people'>) {
  const query = await searchParams
  const path = currentPath('/people', query)
  const viewer = await requireViewer(path, typeof query.lang === 'string' ? query.lang : undefined)

  const [index, graph] = await Promise.all([loadPeopleIndex(viewer.payload), viewerGraph(viewer)])
  const labels = shortLabels(viewer, graph, index.keys())

  const groups = new Map<string, PersonSummary[]>()
  for (const person of index.values()) {
    const letter = initial(person.displayName)
    groups.set(letter, [...(groups.get(letter) ?? []), person])
  }
  const letters = [...groups.keys()].sort((a, b) => a.localeCompare(b))

  return (
    <Shell viewer={viewer} path={path} active="people">
      <h1 className="page-title">Everyone</h1>
      <p className="lede">
        {index.size === 1 ? '1 person' : `${index.size} people`} in the family tree, from A to Z.
      </p>

      {index.size === 0 ? (
        <p className="empty">
          Nobody is in the tree yet. <Link href="/people/new">Add the first person</Link>.
        </p>
      ) : (
        <>
          {letters.length > 1 && (
            <nav className="muted small" aria-label="Jump to letter" style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {letters.map((letter) => (
                <a key={letter} href={`#letter-${encodeURIComponent(letter)}`}>
                  {letter}
                </a>
              ))}
            </nav>
          )}
          <div className="columns">
            {letters.map((letter) => (
              <section key={letter} className="letter-group" id={`letter-${encodeURIComponent(letter)}`}>
                <h2>{letter}</h2>
                <PersonList people={groups.get(letter)!} labels={labels} />
              </section>
            ))}
          </div>
        </>
      )}
    </Shell>
  )
}
