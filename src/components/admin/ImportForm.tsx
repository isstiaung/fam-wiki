'use client'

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
        People CSV (required)
        <br />
        <input type="file" name="people" accept=".csv,text/csv" required />
      </label>
      <label>
        Partnerships CSV (optional)
        <br />
        <input type="file" name="partnerships" accept=".csv,text/csv" />
      </label>
      <div>
        <button type="submit" name="intent" value="check" disabled={!ready || pending}>
          Check
        </button>{' '}
        <button
          type="submit"
          name="intent"
          value="import"
          disabled={!ready || pending || !state.checked || state.errors.length > 0}
        >
          Import
        </button>
        {pending && <span> Working…</span>}
      </div>

      {state.checked && (
        <p>
          Found {state.checked.people} people, {state.checked.links} parent links and{' '}
          {state.checked.partnerships} partnerships.
        </p>
      )}
      {state.errors.length > 0 && (
        <div role="alert" style={{ color: 'var(--theme-error-500)' }}>
          <strong>Fix these first:</strong>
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
          Imported {state.imported.people} people, {state.imported.links} parent links and{' '}
          {state.imported.partnerships} partnerships.
        </p>
      )}
    </form>
  )
}
