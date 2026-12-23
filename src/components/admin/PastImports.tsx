'use client'

import { Banner, Button } from '@payloadcms/ui'
import { useRouter } from 'next/navigation.js'
import { useTranslations } from 'next-intl'
import React, { useState } from 'react'

import { undoImportStep } from './importActions'

export interface PastImportRow {
  changeSet: string
  when: string
  source?: string
  people: number
  updated: number
  unfinished?: boolean
  /** IMPORT in src/lib/import/status.ts: a running import can't be undone yet. */
  state?: 'applying' | 'stopped' | 'done' | 'undoing'
}

/**
 * Past imports with Undo. An undo runs a batch per request until it's done
 * (people it updated get their earlier values back; people it added go).
 */
export function PastImports({ imports }: { imports: PastImportRow[] }) {
  const t = useTranslations('admin.import')
  const router = useRouter()
  const [busy, setBusy] = useState<string>()
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string }>()

  const undo = async (changeSet: string) => {
    setBusy(changeSet)
    setMessage(undefined)
    const total = { removed: 0, restored: 0, kept: 0 }
    try {
      for (;;) {
        const step = await undoImportStep(changeSet)
        if ('error' in step) throw new Error(step.error)
        total.removed += step.removed
        total.restored += step.restored
        total.kept += step.kept
        if (step.done) break
      }
      const parts = [t('removed', { people: total.removed })]
      if (total.restored) parts.push(t('restored', { people: total.restored }))
      if (total.kept) parts.push(t('keptLater', { count: total.kept }))
      setMessage({ type: 'success', text: parts.join(' ') })
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : '' })
    }
    setBusy(undefined)
    router.refresh()
  }

  return (
    <>
      {message && (
        <div role={message.type === 'error' ? 'alert' : 'status'}>
          <Banner type={message.type}>{message.text}</Banner>
        </div>
      )}
      {imports.length > 0 && (
        <table className="fw-table">
          <tbody>
            {imports.map((i) => (
              <tr key={i.changeSet}>
                <td>
                  {t('pastImport', { when: i.when, people: i.people, updated: i.updated })}
                  {i.source && <span className="fw-kind"> · {i.source}</span>}
                  {i.state === 'applying' && <span className="fw-kind"> · {t('running')}</span>}
                  {i.state === 'stopped' && <span className="fw-kind"> · {t('unfinished')}</span>}
                  {i.state === 'undoing' && <span className="fw-kind"> · {t('undoStopped')}</span>}
                </td>
                <td className="fw-actions">
                  <Button
                    type="button"
                    buttonStyle="secondary"
                    size="small"
                    margin={false}
                    disabled={!!busy || i.state === 'applying'}
                    onClick={() => undo(i.changeSet)}
                  >
                    {busy === i.changeSet ? t('undoing') : t('undo')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}
