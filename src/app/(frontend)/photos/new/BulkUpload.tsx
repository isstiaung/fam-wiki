'use client'

import { FolderOpen, ImagePlus, RotateCcw, Tags } from 'lucide-react'
import { useTranslations } from 'next-intl'
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { directUploadProblem, FORM_FILES_LIMIT } from '@/lib/uploadRules'
import { uploadDirect } from '../../directUpload'
import { shrink } from '../../FileInput'
import { isPhotoFile, postPhoto, preparePhoto } from '../imageTools'

type Status = 'waiting' | 'preparing' | 'uploading' | 'done' | 'failed'

interface Item {
  key: number
  file: File
  status: Status
  sent: number
  size: number
  error?: string
  preview?: string
}

/** Photos uploading at once: enough to keep a connection busy, few enough for a phone. */
const AT_ONCE = 3

/** Folder picking works in desktop browsers; phones offer photos instead. */
const folderPickerWorks = () =>
  'webkitdirectory' in HTMLInputElement.prototype && !window.matchMedia('(pointer: coarse)').matches
const noSubscription = () => () => {}

/** Everything under a dropped folder, recursively (Chrome, Edge, Firefox, Safari). */
async function filesFromDrop(items: DataTransferItemList): Promise<File[]> {
  const entries = [...items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => Boolean(e))
  const files: File[] = []
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      files.push(await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)))
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader()
      // readEntries returns at most 100 at a time; keep reading until empty.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
        if (!batch.length) break
        for (const child of batch) await walk(child)
      }
    }
  }
  for (const entry of entries) await walk(entry)
  return files
}

/**
 * Pick or drop many photos (or, on a computer, a whole folder) and upload
 * them a few at a time. Each becomes a draft photo in this sitting's batch,
 * with a small thumbnail made here, ready for tagging.
 */
export function BulkUpload({ batch, tagHref }: { batch: string; tagHref: string }) {
  const t = useTranslations('photos.upload')
  const [items, setItems] = useState<Item[]>([])
  const [dragging, setDragging] = useState(false)
  /** Files that weren't photos (a folder's .DS_Store, a PDF…), left out. */
  const [skipped, setSkipped] = useState(0)
  // The server can't tell, so it renders the button and CSS hides it on touch
  // screens: a button appearing after hydration pushed "Choose photos" aside.
  const canPickFolder = useSyncExternalStore(noSubscription, folderPickerWorks, () => true)
  const nextKey = useRef(0)
  const started = useRef(new Set<number>())
  const controller = useRef(new AbortController())

  const update = (key: number, change: Partial<Item>) =>
    setItems((all) => all.map((i) => (i.key === key ? { ...i, ...change } : i)))

  const busy = items.some((i) => i.status === 'waiting' || i.status === 'preparing' || i.status === 'uploading')

  useEffect(() => {
    if (!busy) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])

  async function run(item: Item) {
    const { signal } = controller.current
    try {
      const file = await shrink(item.file)
      const prepared = await preparePhoto(file)
      update(item.key, { status: 'uploading', size: file.size })

      const form = new FormData()
      for (const [name, value] of Object.entries({
        width: prepared.width,
        height: prepared.height,
        thumbWidth: prepared.thumbWidth,
        thumbHeight: prepared.thumbHeight,
      })) {
        if (value) form.set(name, String(value))
      }
      if (prepared.thumb) form.set('thumb', prepared.thumb, 'thumb.jpg')

      if (file.size <= FORM_FILES_LIMIT) {
        form.set('file', file)
        await postPhoto(form, batch, (sent) => update(item.key, { sent: Math.min(sent, file.size) }), signal)
      } else {
        // Too big for one request: straight to R2 in parts, then file it.
        if (directUploadProblem(file)) throw new Error(t('notAPhoto', { file: file.name }))
        const { id } = await uploadDirect(file, (sent) => update(item.key, { sent }), signal)
        form.set('media', String(id))
        await postPhoto(form, batch, () => {}, signal)
      }
      update(item.key, {
        status: 'done',
        sent: file.size,
        preview: prepared.thumb ? URL.createObjectURL(prepared.thumb) : undefined,
      })
    } catch (error) {
      if (signal.aborted) return
      update(item.key, { status: 'failed', error: (error instanceof Error && error.message) || t('failed') })
    }
  }

  // Keep AT_ONCE uploads going while there are photos waiting.
  useEffect(() => {
    const running = items.filter((i) => i.status === 'preparing' || i.status === 'uploading').length
    const next = items.filter((i) => i.status === 'waiting' && !started.current.has(i.key)).slice(0, AT_ONCE - running)
    for (const item of next) {
      started.current.add(item.key)
      update(item.key, { status: 'preparing' })
      void run(item)
    }
    // run and update only touch state through setItems.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  function add(files: File[]) {
    const photos = files.filter(isPhotoFile)
    const skipped = files.length - photos.length
    setItems((all) => [
      ...all,
      ...photos.map((file) => ({ key: nextKey.current++, file, status: 'waiting' as const, sent: 0, size: file.size })),
    ])
    setSkipped((n) => n + skipped)
  }

  function retry(item: Item) {
    started.current.delete(item.key)
    update(item.key, { status: 'waiting', sent: 0, error: undefined })
  }

  function cancelAll() {
    controller.current.abort()
    controller.current = new AbortController()
    setItems((all) => all.filter((i) => i.status === 'done'))
  }

  const done = items.filter((i) => i.status === 'done')
  const failed = items.filter((i) => i.status === 'failed')
  const total = items.reduce((sum, i) => sum + i.size, 0)
  const sent = items.reduce((sum, i) => sum + (i.status === 'done' ? i.size : i.sent), 0)

  return (
    <div className="bulk-upload">
      <div
        className={dragging ? 'drop-zone dragging' : 'drop-zone'}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={async (event) => {
          event.preventDefault()
          setDragging(false)
          add(await filesFromDrop(event.dataTransfer.items))
        }}
      >
        <ImagePlus size={32} aria-hidden="true" />
        <p className="drop-title">{t('dropHere')}</p>
        <div className="drop-actions">
          <label className="button">
            {t('choosePhotos')}
            <input
              type="file"
              multiple
              accept="image/*"
              className="visually-hidden"
              onChange={(event) => {
                add([...(event.currentTarget.files ?? [])])
                event.currentTarget.value = ''
              }}
            />
          </label>
          {canPickFolder && (
            <label className="button secondary folder-pick">
              <FolderOpen aria-hidden="true" />
              {t('chooseFolder')}
              <input
                type="file"
                multiple
                className="visually-hidden"
                // React doesn't know this attribute; it's set as a plain DOM one.
                {...{ webkitdirectory: '' }}
                onChange={(event) => {
                  add([...(event.currentTarget.files ?? [])])
                  event.currentTarget.value = ''
                }}
              />
            </label>
          )}
        </div>
        <p className="hint">{t('dropHint')}</p>
      </div>

      {skipped > 0 && <p className="hint">{t('skipped', { count: skipped })}</p>}

      {items.length > 0 && (
        <section className="upload-summary" aria-live="polite">
          <div className="upload-summary-head">
            <strong role="status">
              {busy ? t('progress', { done: done.length, total: items.length }) : t('allDone', { count: done.length })}
            </strong>
            {busy && (
              <button type="button" className="link-button" onClick={cancelAll}>
                {t('cancelRest')}
              </button>
            )}
          </div>
          <progress max={total || 1} value={sent} aria-label={t('progressLabel')} />
          {busy && <p className="hint">{t('keepOpen')}</p>}

          {failed.length > 0 && (
            <ul className="direct-uploads">
              {failed.map((item) => (
                <li key={item.key} className="failed">
                  <span className="direct-upload-name">{item.file.name}</span>
                  <span className="direct-upload-status">{item.error}</span>
                  <button type="button" className="link-button" onClick={() => retry(item)}>
                    <RotateCcw size={14} aria-hidden="true" /> {t('retry')}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {done.length > 0 && (
            <>
              <ul className="upload-previews" aria-label={t('uploaded')}>
                {done.map((item) => (
                  <li key={item.key} title={item.file.name}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
                    {item.preview ? <img src={item.preview} alt={item.file.name} /> : <span>{item.file.name}</span>}
                  </li>
                ))}
              </ul>
              <div className="form-actions">
                {busy ? (
                  <a className="button secondary" href={tagHref} target="_blank" rel="noopener">
                    <Tags aria-hidden="true" />
                    {t('tagWhileUploading')}
                  </a>
                ) : (
                  <a className="button" href={tagHref}>
                    <Tags aria-hidden="true" />
                    {t('tagThese', { count: done.length })}
                  </a>
                )}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  )
}
