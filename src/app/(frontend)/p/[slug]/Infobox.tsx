import { ImageIcon } from 'lucide-react'
import Link from 'next/link'
import React from 'react'

import { siblingsOf } from '@/lib/family/graph'
import { formatFuzzyDate } from '@/lib/family/format'
import { NAKSHATRA_OPTIONS, RASI_OPTIONS } from '@/lib/family/traditional'
import type { Person } from '@/payload-types'
import { Avatar } from '../../components'
import type { PersonPageData } from './data'

const option = (options: { label: string; value: string }[], value?: string | null) =>
  options.find((o) => o.value === value)?.label

/** The wiki infobox: photo, key facts, and family with how each relates to you. */
export function Infobox({ data, details }: { data: PersonPageData; details: Person }) {
  const { person, graph, index, labels, base } = data
  const living = details.isLiving !== false
  const facts: [string, string | null | undefined][] = [
    ['Born', formatFuzzyDate(person.birth)],
    ['Died', formatFuzzyDate(person.death)],
    ['Native place', details.nativePlace],
    ['Lives in', living ? details.currentLocation : undefined],
    ['Occupation', details.occupation],
    ['Education', details.education],
    ['Nakshatram', option(NAKSHATRA_OPTIONS, details.nakshatram)],
    ['Rasi', option(RASI_OPTIONS, details.rasi)],
    ['Phone', living ? details.phone : undefined],
    ['Email', living ? details.email : undefined],
  ]
  const shown = facts.filter(([, v]) => v)

  const groups: [string, string[]][] = [
    ['Parents', graph.parents.get(person.id) ?? []],
    ['Partners', graph.partners.get(person.id) ?? []],
    ['Siblings', siblingsOf(graph, person.id)],
    ['Children', graph.children.get(person.id) ?? []],
  ]

  return (
    <aside className="infobox" aria-label={`About ${person.displayName}`}>
      <div className={person.photoUrl ? 'infobox-photo' : 'infobox-photo empty'}>
        {person.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- private files served by Payload
          <img src={person.photoUrl} alt={`${person.displayName}`} />
        ) : (
          <Link href={`${base}/details`}>
            <ImageIcon size={20} aria-hidden="true" />
            Add a photo
          </Link>
        )}
      </div>
      <div className="infobox-body">
        <div className="infobox-name">{person.displayName}</div>
        {shown.length > 0 ? (
          <dl className="facts">
            {shown.map(([label, value]) => (
              <React.Fragment key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </React.Fragment>
            ))}
          </dl>
        ) : (
          <p className="muted small" style={{ margin: 0 }}>
            No details yet. <Link href={`${base}/details`}>Add some</Link>.
          </p>
        )}

        {groups.map(([title, ids]) => {
          const people = ids.map((id) => index.get(id)).filter((p) => p !== undefined)
          if (!people.length) return null
          return (
            <section key={title}>
              <h3>{title}</h3>
              <ul className="relatives">
                {people.map((p) => (
                  <li key={p.id}>
                    <Link href={`/p/${p.slug}`}>
                      <Avatar name={p.displayName} photoUrl={p.photoUrl} size="tiny" />
                      <span className="relative-name">{p.displayName}</span>
                      <span className="relative-label">{labels.get(p.id)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
      </div>
    </aside>
  )
}
