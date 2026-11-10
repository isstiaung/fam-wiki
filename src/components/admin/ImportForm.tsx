'use client'

import { Banner, Button } from '@payloadcms/ui'
import { useTranslations } from 'next-intl'
import React, { startTransition, useActionState, useSyncExternalStore } from 'react'

import { checkOrImport, type ImportState } from './importActions'

const initial: ImportState = { errors: [], warnings: [] }
const noSubscribe = () => () => {}

/**
 * Check, then import, without choosing the files twice. `source` picks the
 * template spreadsheet's two CSVs or a GEDCOM file from another family tree
 * app; both become the same import plan. React resets a form after a
 * `<form action>` completes, which would clear the file inputs, so we submit
 * through onSubmit and call the action ourselves.
 */
export function ImportForm({ source = 'sheet' }: { source?: 'sheet' | 'gedcom' }) {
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
    <form onSubmit={onSubmit} className="fw-import-form">
      <input type="hidden" name="source" value={source} />
      {source === 'gedcom' ? (
        <label className="fw-file">
          <span>{t('gedcomFile')}</span>
          <input type="file" name="gedcom" accept=".ged,.gedcom,text/plain" required />
        </label>
      ) : (
        <>
          <label className="fw-file">
            <span>{t('peopleCsv')}</span>
            <input type="file" name="people" accept=".csv,text/csv" required />
          </label>
          <label className="fw-file">
            <span>{t('partnershipsCsv')}</span>
            <input type="file" name="partnerships" accept=".csv,text/csv" />
          </label>
        </>
      )}
      <div className="fw-decide">
        <Button
          type="submit"
          buttonStyle="secondary"
          margin={false}
          disabled={!ready || pending}
          extraButtonProps={{ name: 'intent', value: 'check' }}
        >
          {t('check')}
        </Button>
        <Button
          type="submit"
          buttonStyle="primary"
          margin={false}
          disabled={!ready || pending || !state.checked || state.errors.length > 0}
          extraButtonProps={{ name: 'intent', value: 'import' }}
        >
          {t('import')}
        </Button>
        {pending && <span className="fw-kind">{t('working')}</span>}
      </div>

      {state.checked && (
        <Banner type={state.errors.length ? 'default' : 'info'}>
          {t('found', {
            people: state.checked.people,
            links: state.checked.links,
            partnerships: state.checked.partnerships,
          })}
        </Banner>
      )}
      {state.errors.length > 0 && (
        <div role="alert">
          <Banner type="error">
            <strong>{t('fixTheseFirst')}</strong>
            <ul>
              {state.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </Banner>
        </div>
      )}
      {state.warnings.length > 0 && (
        <Banner type="warning">
          <ul>
            {state.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Banner>
      )}
      {state.imported && (
        <div role="status">
          <Banner type="success">
            {t('imported', {
              people: state.imported.people,
              links: state.imported.links,
              partnerships: state.imported.partnerships,
            })}
          </Banner>
        </div>
      )}
    </form>
  )
}
