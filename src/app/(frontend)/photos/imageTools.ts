// Browser-side image work for the photo uploader. Workers have no image
// library, so the small copy for galleries is made here, at upload time.

/** Long edge of a thumbnail, matching THUMB_EDGE in src/lib/photos.ts. */
const THUMB_EDGE = 480
const THUMB_QUALITY = 0.78

export interface PreparedPhoto {
  thumb?: Blob
  thumbWidth?: number
  thumbHeight?: number
  /** The photo's own size, upright. */
  width?: number
  height?: number
}

/**
 * Read a photo's size and make a small JPEG of it. Photos the browser can't
 * draw (HEIC in Chrome, say) come back without one and go up as they are.
 */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    return {}
  }
  try {
    const scale = Math.min(1, THUMB_EDGE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const thumb = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', THUMB_QUALITY))
    return {
      thumb: thumb ?? undefined,
      thumbWidth: canvas.width,
      thumbHeight: canvas.height,
      width: bitmap.width,
      height: bitmap.height,
    }
  } finally {
    bitmap.close()
  }
}

const IMAGE_EXTENSION = /\.(jpe?g|png|webp|gif|heic|heif|avif|tiff?|bmp)$/i

/** Folders bring along .DS_Store, Thumbs.db and the like; keep only pictures. */
export const isPhotoFile = (file: File) =>
  file.type ? file.type.startsWith('image/') && file.type !== 'image/svg+xml' : IMAGE_EXTENSION.test(file.name)

/**
 * POST a form to the photo route over XHR (fetch can't report upload
 * progress) and resolve with its JSON, or reject with its error message.
 */
export function postPhoto(
  form: FormData,
  batch: string,
  onProgress: (sent: number) => void,
  signal: AbortSignal,
): Promise<{ id: number; media: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/photos/upload')
    xhr.setRequestHeader('X-Photo-Batch', batch)
    xhr.responseType = 'json'
    xhr.upload.onprogress = (event) => onProgress(event.loaded)
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve(xhr.response)
        : reject(Object.assign(new Error(xhr.response?.error ?? ''), { status: xhr.status }))
    xhr.onerror = () => reject(Object.assign(new Error(''), { status: 0 }))
    xhr.onabort = () => reject(signal.reason)
    signal.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(form)
  })
}
