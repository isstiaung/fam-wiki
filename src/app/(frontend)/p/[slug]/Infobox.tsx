import { ImageIcon } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import React from 'react'

import { siblingsOf } from '@/lib/family/graph'
import { formatFuzzyDate } from '@/lib/family/format'
import { NAKSHATRA_OPTIONS, RASI_OPTIONS } from '@/lib/family/traditional'
import type messages from '@/messages/en'
import type { Person } from '@/payload-types'
import { Avatar } from '../../components'
import type { PersonPageData } from './data'

// Fact and group labels are keyed by meaning; their text is in person.infobox.
type Messages = typeof messages
type FactKey = keyof Messages['person']['infobox']['facts']
type GroupKey = keyof Messages['person']['infobox']['groups']

const option = (options: { label: string; value: string }[], value?: string | null) =>
  options.find((o) => o.value === value)?.label

/** The wiki infobox: photo, key facts, and family with how each relates to you. */
export function Infobox({ data, details }: { data: PersonPageData; details: Person }) {
  const t = useTranslations('person.infobox')
  const tLib = useTranslations('lib')
  const { person, graph, index, labels, base } = data
  const living = details.isLiving !== false
  const facts: [FactKey, string | null | undefined][] = [
    ['born', formatFuzzyDate(person.birth, tLib)],
    ['died', formatFuzzyDate(person.death, tLib)],
    ['nativePlace', details.nativePlace],
    ['livesIn', living ? details.currentLocation : undefined],
    ['occupation', details.occupation],
    ['education', details.education],
    ['nakshatram', option(NAKSHATRA_OPTIONS, details.nakshatram)],
    ['rasi', option(RASI_OPTIONS, details.rasi)],
    ['phone', living ? details.phone : undefined],
    ['email', living ? details.email : undefined],
  ]
  const shown = facts.filter(([, v]) => v)

  const groups: [GroupKey, string[]][] = [
    ['parents', graph.parents.get(person.id) ?? []],
    ['partners', graph.partners.get(person.id) ?? []],
    ['siblings', siblingsOf(graph, person.id)],
    ['children', graph.children.get(person.id) ?? []],
  ]

  return (
    <aside className="infobox" aria-label={t('about', { name: person.displayName })}>
      <div className={person.photoUrl ? 'infobox-photo' : 'infobox-photo empty'}>
        {person.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- private files served by Payload
          <img src={person.photoUrl} alt={person.displayName} />
        ) : (
          <Link href={`${base}/details`}>
            <ImageIcon size={20} aria-hidden="true" />
            {t('addPhoto')}
          </Link>
        )}
      </div>
      <div className="infobox-body">
        <div className="infobox-name">{person.displayName}</div>
        {shown.length > 0 ? (
          <dl className="facts">
            {shown.map(([key, value]) => (
              <React.Fragment key={key}>
                <dt>{t(`facts.${key}`)}</dt>
                <dd>{value}</dd>
              </React.Fragment>
            ))}
          </dl>
        ) : (
          <p className="muted small" style={{ margin: 0 }}>
            {t.rich('noDetails', { link: (chunks) => <Link href={`${base}/details`}>{chunks}</Link> })}
          </p>
        )}

        {groups.map(([key, ids]) => {
          const people = ids.map((id) => index.get(id)).filter((p) => p !== undefined)
          if (!people.length) return null
          return (
            <section key={key}>
              <h3>{t(`groups.${key}`)}</h3>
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
