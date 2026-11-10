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
import type { RestoreState } from '@/lib/backup/restore'
import { runRestore, UndoFailed, type RestoreProgress, type RestoreSummary, type RestoreTransport } from '@/lib/backup/run'

class StepFailed extends Error {}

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
  const data = (await response.json().catch(() => ({}))) as { error?: string }
  if (!response.ok) throw new StepFailed(data.error ?? response.statusText)
  return data as T
}

/** The restore's steps as requests to /backup/restore; files go up through the direct upload routes. */
function webTransport(schema: string | null, createAccounts: boolean, skipped: (file: string) => string): RestoreTransport {
  return {
    start: async () => (await step<{ state: RestoreState }>({ step: 'start', schema })).state,
    users: (users, state) => step({ step: 'users', users, createAccounts, state }),
    async media(doc, entry, archive, state) {
      const zipped = archive.file(entry.path)
      if (!zipped) {
        state.warnings.push(skipped(entry.filename))
        return state
      }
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
    undo: (state) => step({ step: 'undo', state }),
  }
}

type Phase = 'idle' | 'ready' | 'restoring' | 'done' | 'failed'

const noSubscribe = () => () => {}

/**
 * Restore a backup from this browser: the zip is read here, and its records
 * and files go to the site a small batch at a time, so a large backup never
 * hits a Worker's request or CPU limits.
 */
export function RestoreForm({ blocked }: { blocked: boolean }) {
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
    if (phase !== 'restoring') return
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
    try {
      const result = await runRestore(archive, webTransport(archive.manifest.schema, createAccounts, (file) => tLib('backup.fileMissing', { file })), setProgress)
      setSummary(result)
      setPhase('done')
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setError(e instanceof UndoFailed ? t('undoFailed', { error: message }) : t('failed', { error: message }))
      setPhase('failed')
    }
  }

  const counts = archive?.manifest.counts ?? {}
  const percent = progress ? Math.round((progress.done / Math.max(progress.total, 1)) * 100) : 0

  return (
    <div className="fw-import-form">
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
            <Button type="button" buttonStyle="primary" margin={false} disabled={blocked || phase === 'restoring'} onClick={restore}>
              {t('restore')}
            </Button>
            {blocked && <span className="fw-kind">{t('blocked')}</span>}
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
