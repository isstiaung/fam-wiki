'use client'

import { useTranslations } from 'next-intl'
import React, { useEffect, useRef, useState } from 'react'

/** Long edge in pixels for photos from phones: plenty for screens and prints. */
const MAX_EDGE = 2560
const QUALITY = 0.85
/** Smaller photos go up untouched. */
const SHRINK_ABOVE = 1.5 * 1024 * 1024
const DRAWABLE = ['image/jpeg', 'image/png', 'image/webp']

const needsShrinking = (file: File) => DRAWABLE.includes(file.type) && file.size > SHRINK_ABOVE

/**
 * Re-encode a big photo as a JPEG no larger than MAX_EDGE. Workers have no
 * image library to do this on the server, and Claude only reads images up to
 * 5 MB. Anything the browser can't draw (HEIC in Chrome, say) goes up as is.
 */
export async function shrink(file: File): Promise<File> {
  if (!needsShrinking(file)) return file
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const context = canvas.getContext('2d')!
    // JPEG has no transparency; give see-through PNGs a white background.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    })
  } catch {
    return file
  }
}

interface FileInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  /** Gets the chosen files once photos are shrunk, and returns the ones the form should send. */
  onFiles?: (files: File[]) => File[]
  /** While set, the form can't be sent and says this (for example, uploads still running). */
  holdMessage?: string
}

/** A file input that shrinks large photos before the form sends them. */
export function FileInput({ onFiles, holdMessage, ...props }: FileInputProps) {
  const t = useTranslations('forms.fileInput')
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    ref.current?.setCustomValidity(busy ? t('gettingReadyValidity') : (holdMessage ?? ''))
  }, [busy, holdMessage, t])

  return (
    <>
      <input
        {...props}
        ref={ref}
        type="file"
        onChange={async (event) => {
          const input = event.currentTarget
          const files = [...(input.files ?? [])]
          const shrinking = files.some(needsShrinking)
          if (!shrinking && !onFiles) return
          if (shrinking) {
            setBusy(true)
            // Hold the form back until the smaller copies are in place.
            input.setCustomValidity(t('gettingReadyValidity'))
          }
          const ready = await Promise.all(files.map(shrink))
          const keep = onFiles ? onFiles(ready) : ready
          if (keep.length !== files.length || keep.some((file, i) => file !== files[i])) {
            const transfer = new DataTransfer()
            for (const file of keep) transfer.items.add(file)
            input.files = transfer.files
          }
          setBusy(false)
        }}
      />
      {busy && <span className="hint">{t('gettingReady')}</span>}
    </>
  )
}
