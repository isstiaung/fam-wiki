'use client'

import { Paperclip } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import React, { useEffect, useRef, useState } from 'react'

import { DIRECT_UPLOAD_MAX, directUploadProblem, splitForForm } from '@/lib/uploadRules'
import { uploadDirect, UploadFailed } from './directUpload'
import { FileInput } from './FileInput'

interface Upload {
  key: number
  file: File
  sent: number
  status: 'uploading' | 'done' | 'failed'
  id?: number
  error?: string
  controller: AbortController
}

const MB = 1024 * 1024
const IN_MEGABYTES = { style: 'unit', unit: 'megabyte', maximumFractionDigits: 0 } as const

/**
 * The file picker on "Share a memory". Files that fit go with the form, as
 * before; bigger ones upload straight to R2 as soon as they're chosen, with
 * progress, and the form sends their new media ids (like files shared in
 * from WhatsApp) once they're done.
 */
export function MediaFiles({ label, hint, accept }: { label: string; hint: string; accept: string }) {
  const t = useTranslations('forms.directUpload')
  const tLib = useTranslations('lib')
  const format = useFormatter()
  const [uploads, setUploads] = useState<Upload[]>([])
  const nextKey = useRef(0)
  const uploading = uploads.some((u) => u.status === 'uploading')

  // Leaving the page would stop the upload half-way.
  useEffect(() => {
    if (!uploading) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [uploading])

  const update = (key: number, change: Partial<Upload>) =>
    setUploads((all) => all.map((u) => (u.key === key ? { ...u, ...change } : u)))
  const remove = (key: number) => setUploads((all) => all.filter((u) => u.key !== key))

  function start(file: File) {
    const upload: Upload = { key: nextKey.current++, file, sent: 0, status: 'uploading', controller: new AbortController() }
    const problem = directUploadProblem(file)
    if (problem) {
      const max = DIRECT_UPLOAD_MAX / 1024 ** 3
      const error =
        problem === 'tooBig'
          ? tLib('uploads.tooBig', { file: file.name, max })
          : problem === 'empty'
            ? tLib('uploads.empty', { file: file.name })
            : tLib('uploads.notAccepted', { file: file.name })
      setUploads((all) => [...all, { ...upload, status: 'failed', error }])
      return
    }
    setUploads((all) => [...all, upload])
    const { signal } = upload.controller
    uploadDirect(file, (sent) => update(upload.key, { sent }), signal)
      .then(({ id }) => update(upload.key, { status: 'done', id, sent: file.size }))
      .catch((error) => {
        if (signal.aborted) return
        update(upload.key, {
          status: 'failed',
          error: error instanceof UploadFailed && error.message ? error.message : t('failed'),
        })
      })
  }

  return (
    <>
      <label>
        {label}
        <span className="hint">{hint}</span>
        <FileInput
          name="files"
          multiple
          accept={accept}
          holdMessage={uploading ? t('stillUploading') : undefined}
          onFiles={(files) => {
            const { form, direct } = splitForForm(files)
            direct.forEach(start)
            return form
          }}
        />
      </label>
      {uploads.length > 0 && (
        <div>
          {uploading && (
            <p className="hint" style={{ margin: '0 0 8px' }}>
              {t('keepOpen')}
            </p>
          )}
          <ul className="direct-uploads">
            {uploads.map((u) => (
              <li key={u.key} className={u.status === 'failed' ? 'failed' : undefined}>
                <Paperclip size={14} aria-hidden="true" />
                <span className="direct-upload-name">{u.file.name}</span>
                <span className="hint">
                  {format.number(u.file.size / MB, IN_MEGABYTES)}
                </span>
                {u.status === 'uploading' && (
                  <progress max={u.file.size} value={u.sent} aria-label={t('progress', { file: u.file.name })} />
                )}
                <span className="direct-upload-status" role="status">
                  {u.status === 'uploading'
                    ? t('uploading', { percent: Math.floor((u.sent / u.file.size) * 100) })
                    : u.status === 'done'
                      ? t('uploaded')
                      : u.error}
                </span>
                {u.status === 'done' && <input type="hidden" name="sharedMedia" value={u.id} />}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    u.controller.abort()
                    remove(u.key)
                  }}
                >
                  {u.status === 'uploading' ? t('cancel') : t('remove')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
