'use client'

import { useTranslations } from 'next-intl'
import React, { startTransition, useActionState, useSyncExternalStore } from 'react'

import { checkOrImport, type ImportState } from './importActions'

const initial: ImportState = { errors: [], warnings: [] }
const noSubscribe = () => () => {}

/**
 * Check, then import, without choosing the files twice. React resets a form
 * after a `<form action>` completes, which would clear the file inputs, so we
 * submit through onSubmit and call the action ourselves.
 */
export function ImportForm() {
  const t = useTranslations('admin.import')
  const [state, action, pending] = useActionState(checkOrImport, initial)
  // Until hydrated, onSubmit isn't attached and a click would do a plain GET.
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false)

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    const formData = new FormData(event.currentTarget, submitter)
    startTransition(() => action(formData))
  }

  return (
    <form onSubmit={onSubmit} style={{ display: 'grid', gap: 16, maxWidth: 640 }}>
      <label>
        {t('peopleCsv')}
        <br />
        <input type="file" name="people" accept=".csv,text/csv" required />
      </label>
      <label>
        {t('partnershipsCsv')}
        <br />
        <input type="file" name="partnerships" accept=".csv,text/csv" />
      </label>
      <div>
        <button type="submit" name="intent" value="check" disabled={!ready || pending}>
          {t('check')}
        </button>{' '}
        <button
          type="submit"
          name="intent"
          value="import"
          disabled={!ready || pending || !state.checked || state.errors.length > 0}
        >
          {t('import')}
        </button>
        {pending && <span> {t('working')}</span>}
      </div>

      {state.checked && (
        <p>
          {t('found', {
            people: state.checked.people,
            links: state.checked.links,
            partnerships: state.checked.partnerships,
          })}
        </p>
      )}
      {state.errors.length > 0 && (
        <div role="alert" style={{ color: 'var(--theme-error-500)' }}>
          <strong>{t('fixTheseFirst')}</strong>
          <ul>
            {state.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {state.warnings.length > 0 && (
        <ul>
          {state.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {state.imported && (
        <p role="status">
          {t('imported', {
            people: state.imported.people,
            links: state.imported.links,
            partnerships: state.imported.partnerships,
          })}
        </p>
      )}
    </form>
  )
}
