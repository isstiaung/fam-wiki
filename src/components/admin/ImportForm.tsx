'use client'

import { Banner, Button } from '@payloadcms/ui'
import { useRouter } from 'next/navigation.js'
import { useTranslations } from 'next-intl'
import React, { startTransition, useActionState, useId, useState, useSyncExternalStore } from 'react'

import { chunks } from '@/lib/chunks'
import type { Signed, Stage } from '@/lib/import/apply'
import { STEP_SIZE } from '@/lib/import/limits'
import type { ImportField } from '@/lib/import/values'
import { checkImport, importStepAction, undoImportStep, type ImportState, type StepResult } from './importActions'
import { ImportPreview } from './ImportPreview'

/** Warnings shown before the rest fold away. */
const FOLD_WARNINGS = 12

const initial: ImportState = { errors: [], warnings: [] }
const noSubscribe = () => () => {}

export interface KnownSource {
  name: string
  sheetUrl?: string | null
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'importing'; done: number; total: number }
  | { kind: 'undoing' }
  | { kind: 'imported'; result: NonNullable<StepResult['imported']>; notes: string[] }
  | { kind: 'failed'; error: string; undone: boolean; undoError?: string }

/**
 * Check, preview, then import. The sheet is known by a name, so importing it
 * again updates the people it added. Its tabs come from a Google Sheet (when
 * the site has a service account) or two uploaded CSVs; `source="gedcom"` is
 * a GEDCOM file instead. The import itself runs from here a batch at a time
 * (see STEP_SIZE), and is undone if a batch fails.
 *
 * React resets a form after a `<form action>` completes, which would clear
 * the file inputs, so we submit through onSubmit and call the action ourselves.
 */
export function ImportForm({
  source = 'sheet',
  sources,
  serviceAccount,
}: {
  source?: 'sheet' | 'gedcom'
  sources: KnownSource[]
  /** The service account's email, when Google Sheets can be read directly. */
  serviceAccount?: string | null
}) {
  const t = useTranslations('admin.import')
  const router = useRouter()
  const id = useId()
  const [state, action, pending] = useActionState(checkImport, initial)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  // Per person id, the conflicting fields where the admin picked the sheet's value.
  const [useSheet, setUseSheet] = useState<Record<string, ImportField[]>>({})
  const [name, setName] = useState(source === 'gedcom' ? t('defaultGedcomName') : (sources[0]?.name ?? t('defaultSheetName')))
  const known = sources.find((s) => s.name === name.trim())
  const [sheetUrl, setSheetUrl] = useState(known?.sheetUrl ?? '')
  // Until hydrated, onSubmit isn't attached and a click would do a plain GET.
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false)
  const busy = pending || phase.kind === 'importing' || phase.kind === 'undoing'

  const onName = (value: string) => {
    setName(value)
    const match = sources.find((s) => s.name === value.trim())
    if (match?.sheetUrl) setSheetUrl(match.sheetUrl)
  }

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    const formData = new FormData(event.currentTarget, submitter)
    setPhase({ kind: 'idle' })
    setUseSheet({})
    startTransition(() => action(formData))
  }

  const checked = state.checked
  const runImport = async () => {
    if (!checked) return
    const batches: [Stage, Signed[]][] = (['create', 'update', 'parentLinks', 'partnerships'] as const).flatMap((stage) =>
      chunks(checked.ops[stage], STEP_SIZE).map((items) => [stage, items] as [Stage, Signed[]]),
    )
    setPhase({ kind: 'importing', done: 0, total: batches.length })
    const start = await importStepAction({ stage: 'start', source: checked.source, sheetUrl: checked.sheetUrl })
    if (!start.changeSet) return setPhase({ kind: 'failed', error: start.error ?? '', undone: true })
    const changeSet = start.changeSet
    const notes: string[] = []
    try {
      for (const [i, [stage, items]] of batches.entries()) {
        const result = await importStepAction({ stage, changeSet, items, useSheet })
        if (result.error) throw new Error(result.error)
        notes.push(...(result.notes ?? []))
        setPhase({ kind: 'importing', done: i + 1, total: batches.length })
      }
      const finished = await importStepAction({ stage: 'finish', changeSet })
      if (!finished.imported) throw new Error(finished.error)
      setPhase({ kind: 'imported', result: finished.imported, notes })
    } catch (error) {
      // Never leave half a sheet live: take back what the earlier batches wrote.
      setPhase({ kind: 'undoing' })
      let undone = false
      let undoError: string | undefined
      for (let i = 0; i < 1000; i++) {
        const step = await undoImportStep(changeSet, true).catch((e: unknown) => ({ error: e instanceof Error ? e.message : '' }))
        if ('error' in step) {
          // Say why, rather than only that part of it is live.
          undoError = step.error
          break
        }
        if (step.done) {
          undone = true
          break
        }
      }
      setPhase({ kind: 'failed', error: error instanceof Error ? error.message : '', undone, undoError })
    }
    router.refresh()
  }

  const conflicts = checked?.preview.update.reduce((n, u) => n + u.changes.filter((c) => c.conflict).length, 0) ?? 0
  const nothingToDo =
    !!checked &&
    !checked.ops.create.length &&
    !checked.ops.update.length &&
    !checked.ops.parentLinks.length &&
    !checked.ops.partnerships.length

  return (
    <form onSubmit={onSubmit} className="fw-import-form">
      <label className="fw-field">
        <span>{source === 'gedcom' ? t('gedcomName') : t('sourceName')}</span>
        <input
          type="text"
          name="sourceName"
          value={name}
          onChange={(e) => onName(e.target.value)}
          list={`${id}-sources`}
          maxLength={80}
          required
        />
        <small>{source === 'gedcom' ? t('gedcomNameHint') : t('sourceNameHint')}</small>
        <datalist id={`${id}-sources`}>
          {sources.map((s) => (
            <option key={s.name} value={s.name} />
          ))}
        </datalist>
      </label>

      {source === 'gedcom' ? (
        <>
          <label className="fw-file">
            <span>{t('gedcomFile')}</span>
            <input type="file" name="gedcom" accept=".ged,.gedcom,text/plain" />
          </label>
          <div className="fw-decide">
            <Button type="submit" buttonStyle="secondary" margin={false} disabled={!ready || busy} extraButtonProps={{ name: 'from', value: 'gedcom' }}>
              {t('check')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <fieldset className="fw-source">
            <legend>{t('googleTitle')}</legend>
            {serviceAccount ? (
              <>
                <label className="fw-field">
                  <span>{t('sheetUrl')}</span>
                  <input
                    type="url"
                    name="sheetUrl"
                    value={sheetUrl}
                    onChange={(e) => setSheetUrl(e.target.value)}
                    placeholder={t('sheetUrlPlaceholder')}
                  />
                  <small>{t.rich('googleShare', { email: serviceAccount, b: (c) => <strong>{c}</strong> })}</small>
                </label>
                <div className="fw-decide">
                  <Button
                    type="submit"
                    buttonStyle="secondary"
                    margin={false}
                    disabled={!ready || busy || !sheetUrl.trim()}
                    extraButtonProps={{ name: 'from', value: 'google' }}
                  >
                    {t('checkGoogle')}
                  </Button>
                </div>
              </>
            ) : (
              <p className="fw-note">{t('googleOff')}</p>
            )}
          </fieldset>
          <fieldset className="fw-source">
            <legend>{t('filesTitle')}</legend>
            <label className="fw-file">
              <span>{t('peopleCsv')}</span>
              <input type="file" name="people" accept=".csv,text/csv" />
            </label>
            <label className="fw-file">
              <span>{t('partnershipsCsv')}</span>
              <input type="file" name="partnerships" accept=".csv,text/csv" />
            </label>
            <div className="fw-decide">
              <Button type="submit" buttonStyle="secondary" margin={false} disabled={!ready || busy} extraButtonProps={{ name: 'from', value: 'files' }}>
                {t('checkFiles')}
              </Button>
            </div>
          </fieldset>
        </>
      )}

      {pending && <span className="fw-kind">{t('working')}</span>}

      {state.errors.length > 0 && (
        <div role="alert">
          <Banner type="error">
            <strong>{t('fixTheseFirst')}</strong>
            <ul>
              {/* By position: two rows can have the same message. */}
              {state.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </Banner>
        </div>
      )}
      {state.warnings.length > 0 && (
        <Banner type="warning">
          <ul>
            {state.warnings.slice(0, FOLD_WARNINGS).map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
          {/* A sheet with hundreds of rows can warn about each: keep the preview in view. */}
          {state.warnings.length > FOLD_WARNINGS && (
            <details>
              <summary>{t('moreWarnings', { count: state.warnings.length - FOLD_WARNINGS })}</summary>
              <ul>
                {state.warnings.slice(FOLD_WARNINGS).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </details>
          )}
        </Banner>
      )}

      {checked && !pending && (
        <>
          <Banner type="info">
            {t('found', { people: checked.found.people, links: checked.found.links, partnerships: checked.found.partnerships })}
          </Banner>
          <ImportPreview preview={checked.preview} useSheet={useSheet} onUseSheet={setUseSheet} disabled={phase.kind !== 'idle'} />
          {phase.kind === 'idle' && (
            <div className="fw-decide fw-wrap">
              <Button type="button" buttonStyle="primary" margin={false} disabled={!ready || nothingToDo} onClick={runImport}>
                {t('import')}
              </Button>
              {nothingToDo && <span className="fw-kind">{t('nothingToDo')}</span>}
              {conflicts > 0 && <span className="fw-kind">{t('conflictsDefault', { count: conflicts })}</span>}
            </div>
          )}
        </>
      )}

      {phase.kind === 'importing' && (
        <div className="fw-progress" role="status">
          <span>{t('importing', { done: phase.done, total: phase.total })}</span>
          <progress max={phase.total} value={phase.done} />
        </div>
      )}
      {phase.kind === 'undoing' && <span className="fw-kind">{t('undoingFailed')}</span>}
      {phase.kind === 'failed' && (
        <div role="alert">
          <Banner type="error">{phase.undone ? t('failedUndone', { error: phase.error }) : t('failedNotUndone', { error: phase.error, undoError: phase.undoError || 'none' })}</Banner>
        </div>
      )}
      {phase.kind === 'imported' && (
        <div role="status">
          <Banner type="success">
            {t('imported', {
              people: phase.result.people,
              updated: phase.result.updated,
              links: phase.result.links,
              partnerships: phase.result.partnerships,
            })}
            {phase.notes.length > 0 && (
              <ul>
                {phase.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
          </Banner>
        </div>
      )}
    </form>
  )
}
