'use client'

import { Search, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import React, { useEffect, useRef, useState } from 'react'

export interface PickerPerson {
  id: string
  name: string
  nicknames: string[]
  /** How they're related to the viewer, to tell two Ravis apart. */
  label?: string
}

/**
 * Choose people: type to narrow the list, tick to choose. Each chosen person
 * is submitted as a checkbox (or, with `multiple={false}`, a radio) named
 * `name`, so it reads like a select in a server action.
 */
export function PeoplePicker({
  name,
  people,
  legend,
  hint,
  defaultSelected = [],
  required = false,
  multiple = true,
  requiredMessage,
}: {
  name: string
  people: PickerPerson[]
  legend: string
  hint?: string
  defaultSelected?: string[]
  required?: boolean
  multiple?: boolean
  requiredMessage?: string
}) {
  const t = useTranslations('forms.peoplePicker')
  const missing = requiredMessage ?? t('required')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(defaultSelected)
  const search = useRef<HTMLInputElement>(null)
  const byId = new Map(people.map((p) => [p.id, p]))

  const q = query.trim().toLowerCase()
  const matches = (p: PickerPerson) => !q || [p.name, ...p.nicknames].some((n) => n.toLowerCase().includes(q))
  const shown = people.filter(matches)
  const toggle = (id: string, on: boolean) =>
    setSelected((current) =>
      on ? [...(multiple ? current.filter((x) => x !== id) : []), id] : current.filter((x) => x !== id),
    )

  // Checkboxes can't require "at least one", so the search box carries the message.
  useEffect(() => {
    search.current?.setCustomValidity(required && !selected.length ? missing : '')
  }, [required, missing, selected])

  return (
    <fieldset className="people-picker">
      <legend>{legend}</legend>
      {hint && <span className="hint">{hint}</span>}

      <div className="picker-search">
        <Search size={16} aria-hidden="true" />
        <input
          ref={search}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter picks the only match instead of submitting the form.
            if (e.key !== 'Enter') return
            e.preventDefault()
            if (shown.length === 1) {
              toggle(shown[0].id, !selected.includes(shown[0].id))
              setQuery('')
            }
          }}
          placeholder={t('searchPlaceholder')}
          aria-label={t('search', { legend })}
          // Names: a phone keyboard shouldn't "correct" or capitalise them.
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </div>

      <ul className="picker-list">
        {people.map((p) => (
          <li key={p.id} hidden={!matches(p)}>
            <label>
              <input
                type={multiple ? 'checkbox' : 'radio'}
                name={name}
                value={p.id}
                checked={selected.includes(p.id)}
                onChange={(e) => toggle(p.id, e.target.checked)}
              />
              <span className="picker-name">
                {p.name}
                {p.nicknames.length > 0 && ` (${p.nicknames.join(', ')})`}
              </span>
              {p.label && <span className="picker-label">{p.label}</span>}
            </label>
          </li>
        ))}
        {shown.length === 0 && (
          <li className="picker-empty">
            {query.trim()
              ? t.rich('nobodyCalled', {
                  query: query.trim(),
                  link: (chunks) => <a href={`/people/new?name=${encodeURIComponent(query.trim())}`}>{chunks}</a>,
                })
              : t('nobodyYet')}
          </li>
        )}
      </ul>

      {/* Under the list, not above it: a chip appearing (or a new row of them)
          must not push down the row someone is about to tick next. */}
      {selected.length > 0 && (
        <ul className="picked" aria-label={t('chosen', { legend })}>
          {selected.map((id) => (
            <li key={id}>
              {byId.get(id)?.name}
              <button type="button" onClick={() => toggle(id, false)} aria-label={t('remove', { name: byId.get(id)?.name ?? '' })}>
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  )
}
