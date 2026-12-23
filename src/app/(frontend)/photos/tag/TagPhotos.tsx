'use client'

import { ArrowLeft, ArrowRight, Check, Copy, Keyboard, Sparkles, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import React, { useCallback, useEffect, useRef, useState, useTransition } from 'react'

import { chunks } from '@/lib/chunks'
import type { PhotoView } from '@/lib/photos'
import { PeoplePicker, type PickerPerson } from '../../PeoplePicker'
import { deletePhoto, publishPhotos, savePhotoTags } from '../actions'

export type TagPhoto = PhotoView & { dateInput: string; circa: boolean; canDelete: boolean }

interface Tags {
  people: string[]
  caption: string
  date: string
  circa: boolean
  place: string
}

const tagsOf = (p: TagPhoto): Tags => ({
  people: p.people.map((x) => x.id),
  caption: p.caption ?? '',
  date: p.dateInput,
  circa: p.circa,
  place: p.place ?? '',
})

/** Whether two sets of tags say the same thing. */
const sameTags = (a: Tags, b: Tags) =>
  [...a.people].sort().join() === [...b.people].sort().join() &&
  a.caption.trim() === b.caption.trim() &&
  a.date.trim() === b.date.trim() &&
  (a.circa || !a.date.trim()) === (b.circa || !b.date.trim()) &&
  a.place.trim() === b.place.trim()

const isTagged = (p: TagPhoto) => p.people.length > 0 || Boolean(p.caption || p.dateInput || p.place)

/** Typing in a field: single-letter shortcuts stay out of the way. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/** The shortcuts listed under "Keyboard shortcuts" (photos.tag.keys). */
const SHORTCUTS = ['next', 'previous', 'save', 'people', 'caption', 'date', 'place', 'repeat', 'suggestion'] as const

/**
 * The tagging screen: every photo in a strip, one at a time in the editor.
 * Moving on saves the photo if anything changed, so tagging is mostly typing
 * names and pressing Enter. Keys: ←/→ (or J/K) move, P people, C caption,
 * D date, L place, R same as last, U use suggestion, ⌘/Ctrl+Enter save.
 */
export function TagPhotos({
  photos: initial,
  people,
  places,
  isAdmin,
}: {
  photos: TagPhoto[]
  people: PickerPerson[]
  places: string[]
  isAdmin: boolean
}) {
  const t = useTranslations('photos.tag')
  const [photos, setPhotos] = useState(initial)
  const [index, setIndex] = useState(0)
  // Bumped to remount the form with new defaults ("same as last", after a save).
  const [revision, setRevision] = useState(0)
  const [defaults, setDefaults] = useState<Tags>(() => tagsOf(initial[0]))
  const [error, setError] = useState<string>()
  const [status, setStatus] = useState<string>()
  const [showKeys, setShowKeys] = useState(false)
  const [pending, startTransition] = useTransition()
  /** The tags last saved, for "Same as last". */
  const [last, setLast] = useState<Tags | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const strip = useRef<HTMLOListElement>(null)

  const photo = photos[index]
  const taggedCount = photos.filter(isTagged).length
  const waiting = photos.filter((p) => p.pending)

  /** What the form says right now. */
  const current = useCallback((): Tags => {
    const data = new FormData(form.current ?? undefined)
    return {
      people: data.getAll('people').map(String),
      caption: String(data.get('caption') ?? ''),
      date: String(data.get('date') ?? ''),
      circa: data.get('circa') === 'on',
      place: String(data.get('place') ?? ''),
    }
  }, [])

  const show = useCallback(
    (next: number, list = photos) => {
      const i = Math.max(0, Math.min(list.length - 1, next))
      setIndex(i)
      setDefaults(tagsOf(list[i]))
      setRevision((r) => r + 1)
      setError(undefined)
      strip.current?.children[i]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    },
    [photos],
  )

  /** Save this photo if it changed, then go to `next` (or stay). */
  const saveAndGo = useCallback(
    (next: number, force = false) => {
      if (pending) return
      const tags = current()
      if (!force && sameTags(tags, tagsOf(photo))) return show(next)
      startTransition(async () => {
        const result = await savePhotoTags({ id: photo.id, ...tags })
        if (!result.photo) {
          setError(result.error)
          return
        }
        setLast(tags)
        const saved = { ...result.photo, dateInput: tags.date.trim(), circa: tags.circa, canDelete: photo.canDelete }
        const list = photos.map((p) => (p.id === photo.id ? saved : p))
        setPhotos(list)
        // An admin's save waits too when someone's edit to a live photo is already in the queue.
        setStatus(result.photo.pending ? t('savedForReview') : t('savedLive'))
        show(next, list)
      })
    },
    [current, isAdmin, pending, photo, photos, show, t],
  )

  function sameAsLast() {
    if (!last) return
    // Keep this photo's caption; people, date and place usually repeat.
    const now = current()
    setDefaults({ ...last, caption: now.caption })
    setRevision((r) => r + 1)
  }

  function useSuggestion() {
    if (!photo.suggestion) return
    setDefaults({ ...current(), caption: photo.suggestion })
    setRevision((r) => r + 1)
  }

  function remove() {
    if (!window.confirm(t('confirmDelete'))) return
    startTransition(async () => {
      const result = await deletePhoto(photo.id)
      if (!result.ok) {
        setError(result.error)
        return
      }
      const list = photos.filter((p) => p.id !== photo.id)
      setPhotos(list)
      setStatus(t('deleted'))
      if (list.length) show(Math.min(index, list.length - 1), list)
    })
  }

  function publishAll() {
    startTransition(async () => {
      const ids = waiting.map((p) => p.id)
      let count = 0
      // A publish request takes at most MAX_IN ids (one D1 `in` query).
      for (const part of chunks(ids)) {
        count += (await publishPhotos(part)).published
      }
      setPhotos((list) => list.map((p) => (ids.includes(p.id) ? { ...p, pending: false } : p)))
      setStatus(t('publishedAll', { count }))
    })
  }

  useEffect(() => {
    const focus = (selector: string) => {
      const el = form.current?.querySelector<HTMLElement>(selector)
      el?.focus()
    }
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault()
        saveAndGo(index + 1, true)
        return
      }
      if (event.key === 'Escape' && typing(event.target)) {
        ;(event.target as HTMLElement).blur()
        return
      }
      if (typing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return
      const actions: Record<string, () => void> = {
        ArrowRight: () => saveAndGo(index + 1),
        j: () => saveAndGo(index + 1),
        ArrowLeft: () => saveAndGo(index - 1),
        k: () => saveAndGo(index - 1),
        p: () => focus('.picker-search input'),
        '/': () => focus('.picker-search input'),
        c: () => focus('textarea[name=caption]'),
        d: () => focus('input[name=date]'),
        l: () => focus('input[name=place]'),
        r: sameAsLast,
        u: useSuggestion,
        '?': () => setShowKeys((s) => !s),
      }
      const action = actions[event.key]
      if (action) {
        event.preventDefault()
        action()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Leaving with unsaved tags would lose them.
  useEffect(() => {
    if (!photo) return
    const warn = (event: BeforeUnloadEvent) => {
      if (!sameTags(current(), tagsOf(photo))) event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [current, photo])

  if (!photo) {
    return (
      <p className="empty">
        {t('allGone')} <Link href="/photos">{t('seeAllPhotos')}</Link>
      </p>
    )
  }

  const atEnd = index === photos.length - 1

  return (
    <div className="tagger">
      <div className="tagger-bar">
        <span role="status">
          {t('progress', { tagged: taggedCount, total: photos.length })}
          {status && <span className="tagger-status"> · {status}</span>}
        </span>
        <span className="tagger-bar-actions">
          {isAdmin && waiting.length > 0 && (
            <button type="button" className="button secondary" onClick={publishAll} disabled={pending}>
              {t('publishAll', { count: waiting.length })}
            </button>
          )}
          <button
            type="button"
            className="link-button tagger-keys-toggle"
            aria-expanded={showKeys}
            onClick={() => setShowKeys((s) => !s)}
          >
            <Keyboard size={16} aria-hidden="true" /> {t('shortcuts')}
          </button>
        </span>
      </div>

      {showKeys && (
        <dl className="tagger-keys">
          {SHORTCUTS.map((key) => (
            <div key={key}>
              <dt>{t(`keys.${key}.key`)}</dt>
              <dd>{t(`keys.${key}.does`)}</dd>
            </div>
          ))}
        </dl>
      )}

      <ol className="tagger-strip" ref={strip} aria-label={t('allPhotos')}>
        {photos.map((p, i) => (
          <li key={p.id}>
            <button
              type="button"
              aria-current={i === index ? 'true' : undefined}
              aria-label={t('photoNumber', { n: i + 1, tagged: isTagged(p) ? 'yes' : 'no' })}
              onClick={() => saveAndGo(i)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- private files served by Payload */}
              <img src={p.thumbUrl} alt="" loading="lazy" decoding="async" />
              {isTagged(p) && (
                <span className="tagger-done" aria-hidden="true">
                  <Check size={12} />
                </span>
              )}
            </button>
          </li>
        ))}
      </ol>

      <div className="tagger-main">
        <figure className="tagger-stage">
          {/* The thumbnail shows at once; the photo itself replaces it when loaded. */}
          {/* eslint-disable-next-line @next/next/no-img-element -- private files served by Payload */}
          <img
            key={photo.id}
            src={photo.url}
            alt={photo.caption ?? ''}
            style={{ backgroundImage: `url("${photo.thumbUrl}")` }}
            width={photo.width}
            height={photo.height}
          />
          <figcaption className="muted small">
            {t('position', { n: index + 1, total: photos.length })}
            {photo.pending && <span className="entry-pending">{t('pending')}</span>}
          </figcaption>
        </figure>

        <form
          key={`${photo.id}-${revision}`}
          ref={form}
          className="tagger-form"
          onSubmit={(event) => {
            event.preventDefault()
            saveAndGo(atEnd ? index : index + 1, true)
          }}
        >
          <PeoplePicker
            name="people"
            legend={t('whoIsInIt')}
            hint={t('whoIsInItHint')}
            people={people}
            defaultSelected={defaults.people}
          />
          <label>
            {t('caption')}
            <textarea name="caption" rows={3} defaultValue={defaults.caption} />
          </label>
          {photo.suggestion && defaults.caption !== photo.suggestion && (
            <p className="tagger-suggestion">
              <Sparkles size={14} aria-hidden="true" />
              <span>
                <span className="muted">{t('suggestion')}</span> {photo.suggestion}
              </span>
              <button type="button" className="link-button" onClick={useSuggestion}>
                {t('useSuggestion')}
              </button>
            </p>
          )}
          <div className="field-grid">
            <label>
              {t('when')}
              <input name="date" defaultValue={defaults.date} placeholder={t('datePlaceholder')} autoComplete="off" />
            </label>
            <label>
              {t('where')}
              <input name="place" defaultValue={defaults.place} list="photo-places" autoComplete="off" maxLength={200} />
              <datalist id="photo-places">
                {places.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </label>
            <label className="inline">
              <input type="checkbox" name="circa" defaultChecked={defaults.circa} /> {t('circa')}
            </label>
          </div>

          <div className="tagger-actions">
            <button type="submit" className="button" disabled={pending}>
              {atEnd ? t('save') : t('saveAndNext')}
            </button>
            <button type="button" className="button secondary" onClick={sameAsLast} disabled={!last}>
              <Copy aria-hidden="true" />
              {t('sameAsLast')}
            </button>
            <span className="tagger-nav">
              <button
                type="button"
                className="button secondary"
                onClick={() => saveAndGo(index - 1)}
                disabled={index === 0 || pending}
                aria-label={t('previous')}
              >
                <ArrowLeft aria-hidden="true" />
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() => saveAndGo(index + 1)}
                disabled={atEnd || pending}
                aria-label={t('next')}
              >
                <ArrowRight aria-hidden="true" />
              </button>
            </span>
            {photo.canDelete && (
              <button type="button" className="link-button tagger-delete" onClick={remove} disabled={pending}>
                <Trash2 size={14} aria-hidden="true" /> {t('delete')}
              </button>
            )}
          </div>

          {/* Under the buttons: a failed save, a moment after the click, mustn't push them down. */}
          {error && <p className="notice error">{error}</p>}
        </form>
      </div>
    </div>
  )
}
