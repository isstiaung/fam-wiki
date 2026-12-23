'use client'

import { BlobWriter, Uint8ArrayWriter } from '@zip.js/zip.js/index-native.js'
import { Banner, Button } from '@payloadcms/ui'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { UploadFailed, uploadDirect } from '@/app/(frontend)/directUpload'
import { openBackup, type BackupArchive } from '@/lib/backup/archive'
import { MAX_THUMBNAIL_BYTES } from '@/lib/backup/format'
import { setMapped } from '@/lib/backup/remap'
import { RESTORE_HEARTBEAT_MS, type RestoreState } from '@/lib/backup/restore'
import { runRestore, StepFailed, UndoFailed, type RestoreProgress, type RestoreSummary, type RestoreTransport } from '@/lib/backup/run'

/** A thumbnail rides along in the JSON step as base64 (it's tens of kilobytes). */
function toBase64(bytes: Uint8Array) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

async function step<T>(body: Record<string, unknown>): Promise<T> {
  const response = await fetch('/backup/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = (await response.json().catch(() => ({}))) as { error?: string; state?: RestoreState }
  // A failed step hands back what it had done, so the undo can remove that too.
  if (!response.ok) throw new StepFailed(data.error ?? response.statusText, data.state)
  return data as T
}

/** The restore's steps as requests to /backup/restore; files go up through the direct upload routes. */
function webTransport(schema: string | null, createAccounts: boolean): RestoreTransport {
  return {
    start: async () => (await step<{ state: RestoreState }>({ step: 'start', schema })).state,
    users: (users, state) => step({ step: 'users', users, createAccounts, state }),
    async media(doc, entry, archive, state) {
      const zipped = archive.file(entry.path)!
      const blob = await zipped.getData(new BlobWriter(entry.mimeType))
      let id: number
      try {
        ;({ id } = await uploadDirect(new File([blob], entry.filename, { type: entry.mimeType }), () => {}, new AbortController().signal))
      } catch (error) {
        // A type direct uploads refuse (SVG, say): keep going without it.
        if (error instanceof UploadFailed && error.status >= 400 && error.status < 500) {
          state.warnings.push(`${entry.filename}: ${error.message}`)
          return state
        }
        throw error
      }
      // Remember it at once, so an undo removes it even if the next request fails.
      setMapped(state.ids, 'media', doc.id, id)
      const thumb = entry.thumbnail && entry.thumbnail.size <= MAX_THUMBNAIL_BYTES ? archive.file(entry.thumbnail.path) : undefined
      const thumbnail = thumb ? toBase64(await thumb.getData(new Uint8ArrayWriter())) : undefined
      return (await step<{ state: RestoreState }>({ step: 'media', items: [{ doc, id, thumbnail }], state })).state
    },
    records: async (slug, items, state) => (await step<{ state: RestoreState }>({ step: 'records', slug, items, state })).state,
    finish: async (users, kinship, state) => (await step<{ state: RestoreState }>({ step: 'finish', users, kinship, state })).state,
    complete: async (state) => (await step<{ state: RestoreState }>({ step: 'complete', state })).state,
    undo: (state) => step({ step: 'undo', state }),
    end: async (state) => {
      await step({ step: 'end', state: { restoreId: state.restoreId } })
    },
  }
}

type Phase = 'idle' | 'ready' | 'restoring' | 'done' | 'failed' | 'clearing' | 'cleared'

const noSubscribe = () => () => {}

/**
 * Restore a backup from this browser: the zip is read here, and its records
 * and files go to the site a small batch at a time, so a large backup never
 * hits a Worker's request or CPU limits. `unfinished` is when a restore that
 * stopped part-way started: what it left can be cleared from here.
 * `running` is a restore still going in another tab or on the command line
 * (RESTORE in src/lib/backup/restore.ts): nothing to do here but wait.
 */
export function RestoreForm({
  blocked,
  unfinished,
  running,
}: {
  blocked: boolean
  unfinished?: string
  running?: { startedAt: string; heartbeatAt: string }
}) {
  const t = useTranslations('admin.backup')
  const tLib = useTranslations('lib')
  const [archive, setArchive] = useState<BackupArchive>()
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string>()
  const [progress, setProgress] = useState<RestoreProgress>()
  const [summary, setSummary] = useState<RestoreSummary>()
  const [createAccounts, setCreateAccounts] = useState(false)
  const opened = useRef<BackupArchive>(undefined)
  // Until hydrated, choosing a file would do nothing.
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false)

  // Leaving mid-restore would strand half a site.
  useEffect(() => {
    if (phase !== 'restoring' && phase !== 'clearing') return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [phase])

  const choose = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    setError(undefined)
    setSummary(undefined)
    setArchive(undefined)
    setPhase('idle')
    await opened.current?.close()
    if (!file) return
    try {
      const backup = await openBackup(file, tLib)
      opened.current = backup
      setArchive(backup)
      setPhase('ready')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const restore = async () => {
    if (!archive) return
    setPhase('restoring')
    setError(undefined)
    // While a big file uploads no step runs: keep telling the site this restore is alive.
    let restoreId: string | undefined
    const transport = webTransport(archive.manifest.schema, createAccounts)
    const start = transport.start
    transport.start = async () => {
      const state = await start()
      restoreId = state.restoreId
      return state
    }
    const heartbeat = setInterval(() => {
      if (restoreId) step({ step: 'heartbeat', state: { restoreId } }).catch(() => {})
    }, RESTORE_HEARTBEAT_MS)
    try {
      const result = await runRestore(archive, transport, tLib, setProgress)
      setSummary(result)
      setPhase('done')
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setError(e instanceof UndoFailed ? t('undoFailed', { error: message }) : t('failed', { error: message }))
      setPhase('failed')
    } finally {
      clearInterval(heartbeat)
    }
  }

  /** Remove what an unfinished restore left, a batch per request. */
  const clear = async () => {
    if (!window.confirm(t('clearConfirm'))) return
    setPhase('clearing')
    setError(undefined)
    try {
      while (!(await step<{ done: boolean }>({ step: 'clear' })).done);
      setPhase('cleared')
    } catch (e) {
      setError(t('clearFailed', { error: e instanceof Error ? e.message : String(e) }))
      setPhase('failed')
    }
  }

  const counts = archive?.manifest.counts ?? {}
  const missing = archive?.manifest.missing ?? []
  const percent = progress ? Math.round((progress.done / Math.max(progress.total, 1)) * 100) : 0

  if (running) {
    return (
      <div className="fw-import-form" role="status">
        <Banner type="info">
          {t('runningElsewhere', { started: new Date(running.startedAt).toLocaleString(), last: new Date(running.heartbeatAt).toLocaleString() })}
        </Banner>
      </div>
    )
  }

  if (unfinished && phase !== 'cleared') {
    return (
      <div className="fw-import-form">
        <Banner type="error">{t('unfinished', { when: new Date(unfinished).toLocaleString() })}</Banner>
        <div className="fw-decide">
          <Button type="button" buttonStyle="error" margin={false} disabled={!ready || phase === 'clearing'} onClick={clear}>
            {phase === 'clearing' ? t('clearing') : t('clear')}
          </Button>
        </div>
        {error && (
          <div role="alert">
            <Banner type="error">{error}</Banner>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="fw-import-form">
      {phase === 'cleared' && (
        <div role="status">
          <Banner type="success">{t('cleared')}</Banner>
        </div>
      )}
      <label className="fw-file">
        <span>{t('chooseFile')}</span>
        <input type="file" name="backup" accept=".zip,application/zip" onChange={choose} disabled={!ready || phase === 'restoring'} />
      </label>

      {archive && (
        <Banner type="info">
          {t('contains', {
            when: new Date(archive.manifest.createdAt).toLocaleString(),
            people: counts.people ?? 0,
            posts: counts.entries ?? 0,
            files: counts.mediaFiles ?? 0,
            accounts: counts.users ?? 0,
          })}
        </Banner>
      )}

      {missing.length > 0 && (
        <Banner type="warning">
          <strong>{t('missingFiles', { count: missing.length })}</strong>
          <ul>
            {missing.slice(0, 20).map((m) => (
              <li key={`${m.id}-${m.thumbnail ? 't' : 'f'}`}>{m.thumbnail ? t('missingThumbnail', { file: m.filename }) : m.filename}</li>
            ))}
            {missing.length > 20 && <li>{t('andMore', { count: missing.length - 20 })}</li>}
          </ul>
        </Banner>
      )}

      {archive && phase !== 'done' && (
        <>
          <label className="fw-check">
            <input
              type="checkbox"
              checked={createAccounts}
              onChange={(e) => setCreateAccounts(e.target.checked)}
              disabled={phase === 'restoring'}
            />
            <span>{t('createAccounts')}</span>
          </label>
          <div className="fw-decide">
            <Button type="button" buttonStyle="primary" margin={false} disabled={(blocked && phase !== 'cleared') || phase === 'restoring'} onClick={restore}>
              {t('restore')}
            </Button>
            {blocked && phase !== 'cleared' && <span className="fw-kind">{t('blocked')}</span>}
          </div>
        </>
      )}

      {phase === 'restoring' && progress && (
        <div role="status" className="fw-progress">
          <progress max={100} value={percent} />
          <span className="fw-kind">
            {t('progress', { stage: progress.stage, collection: progress.collection ?? '', percent })}
          </span>
        </div>
      )}

      {error && (
        <div role="alert">
          <Banner type="error">{error}</Banner>
        </div>
      )}

      {phase === 'done' && summary && (
        <div role="status">
          <Banner type="success">
            {t('restored', {
              people: summary.counts.people ?? 0,
              posts: summary.counts.entries ?? 0,
              files: summary.counts.media ?? 0,
            })}{' '}
            <Link href="/">{t('viewSite')}</Link>
          </Banner>
          {summary.created.length > 0 && (
            <Banner type="warning">
              <strong>{t('accountsCreated')}</strong>
              <ul>
                {summary.created.map((a) => (
                  <li key={a.email}>{t('account', { email: a.email, role: a.role })}</li>
                ))}
              </ul>
            </Banner>
          )}
          {summary.warnings.length > 0 && (
            <Banner type="default">
              <strong>{t('warnings')}</strong>
              <ul>
                {summary.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </Banner>
          )}
        </div>
      )}
    </div>
  )
}
