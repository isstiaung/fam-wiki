'use client'

import { useTranslations } from 'next-intl'
import React, { useState } from 'react'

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
async function shrink(file: File): Promise<File> {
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

/** A file input that shrinks large photos before the form sends them. */
export function FileInput(props: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'>) {
  const t = useTranslations('forms.fileInput')
  const [busy, setBusy] = useState(false)
  return (
    <>
      <input
        {...props}
        type="file"
        onChange={async (event) => {
          const input = event.currentTarget
          const files = [...(input.files ?? [])]
          if (!files.some(needsShrinking)) return
          setBusy(true)
          // Hold the form back until the smaller copies are in place.
          input.setCustomValidity(t('gettingReadyValidity'))
          const ready = await Promise.all(files.map(shrink))
          const transfer = new DataTransfer()
          for (const file of ready) transfer.items.add(file)
          input.files = transfer.files
          input.setCustomValidity('')
          setBusy(false)
        }}
      />
      {busy && <span className="hint">{t('gettingReady')}</span>}
    </>
  )
}
