import Link from 'next/link'
import { useTranslations } from 'next-intl'
import React from 'react'

import type { KinshipLabel, KinshipResult } from '@/lib/family/kinship'
import { formatLifespan } from '@/lib/family/format'
import { initials } from '@/lib/text'
import type { PersonSummary } from '@/lib/family/load'

/** A success message, or an error passed back from a server action via `?error=`. */
export function Notice({ message, error }: { message?: string; error?: string | string[] }) {
  const text = typeof error === 'string' ? error : message
  if (!text) return null
  const failed = typeof error === 'string'
  // Read out on arrival too: an error at once, a confirmation politely.
  return (
    <p className={`notice${failed ? ' error' : ''}`} role={failed ? 'alert' : 'status'}>
      {text}
    </p>
  )
}

/**
 * For an admin on an edit form when a change to the record is already
 * waiting: theirs will join it in the review queue (see heldForReview).
 */
export function HeldNotice({ who }: { who: string }) {
  const t = useTranslations('common')
  return (
    <p className="notice pending">
      {t.rich('heldForReview', {
        who: who || t('someone'),
        link: (chunks) => <Link href="/admin/review">{chunks}</Link>,
      })}
    </p>
  )
}

/** "Periyappa" or "பெரியப்பா (Periyappa)". */
export function termText(label: KinshipLabel): string {
  return label.latin ? `${label.native} (${label.latin})` : label.native
}

export function Avatar({
  name,
  photoUrl,
  size,
}: {
  name: string
  photoUrl?: string | null
  size?: 'small' | 'tiny'
}) {
  return (
    <span className={size ? `avatar ${size}` : 'avatar'} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- private files served by Payload */}
      {photoUrl ? <img src={photoUrl} alt="" /> : initials(name)}
    </span>
  )
}

/** "Your மாமா Maama", with the turmeric marker; also any other ways they're related. */
export function KinshipBadge({ result, showKey = false }: { result: KinshipResult; showKey?: boolean }) {
  const t = useTranslations('person.kinship')
  if (result.self) {
    return (
      <div className="kinship">
        <span className="kinship-term">
          <strong>{t('self')}</strong>
        </span>
      </div>
    )
  }
  if (!result.primary) return null
  return (
    <div className="kinship">
      <span className="kinship-term">
        {t.rich('your', { term: result.primary.native, strong: (chunks) => <strong>{chunks}</strong> })}
        {result.primary.latin && <small>{result.primary.latin}</small>}
      </span>
      {result.also.length > 0 && (
        <span className="kinship-also">{t('also', { terms: result.also.map(termText).join(', ') })}</span>
      )}
      {/* Admins can override any term in Admin → Kinship terms using this key. */}
      {showKey && <span className="kinship-key">{t('termKey', { key: result.primary.key })}</span>}
    </div>
  )
}

export function PersonList({
  people,
  labels,
  language,
}: {
  people: PersonSummary[]
  labels: Map<string, string>
  language?: string
}) {
  const tLib = useTranslations('lib')
  return (
    <ul className="people">
      {people.map((p) => {
        const lifespan = formatLifespan(p.birth, p.death, p.isLiving, tLib)
        const meta = [p.nicknames.join(', '), lifespan].filter(Boolean)
        return (
          <li key={p.id}>
            <Link href={language ? `/p/${p.slug}?lang=${language}` : `/p/${p.slug}`}>
              <Avatar name={p.displayName} size="small" />
              <span className="person-text">
                <span className="person-name">{p.displayName}</span>
                {meta.length > 0 && <span className="person-meta"> {meta.join(', ')}</span>}
              </span>
              {labels.has(p.id) && <span className="person-label">{labels.get(p.id)}</span>}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
