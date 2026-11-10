import { mimeTypeOf } from '@/lib/uploadRules'

// The browser half of a direct upload (the server half is src/lib/directUpload.ts).

/** A failed upload, with the server's message to show when there is one. */
export class UploadFailed extends Error {
  constructor(
    message: string | undefined,
    readonly status: number,
  ) {
    super(message ?? '')
  }
}

interface Part {
  partNumber: number
  etag: string
}

async function postJson<T>(path: string, body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  const data = (await response.json().catch(() => ({}))) as { error?: string }
  if (!response.ok) throw new UploadFailed(data.error, response.status)
  return data as T
}

/** One part, over XHR because fetch can't report upload progress. */
function sendPart(token: string, n: number, body: Blob, onProgress: (sent: number) => void, signal: AbortSignal) {
  return new Promise<Part>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/uploads/part?n=${n}`)
    xhr.setRequestHeader('X-Upload-Token', token)
    xhr.responseType = 'json'
    xhr.upload.onprogress = (event) => onProgress(event.loaded)
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve(xhr.response) : reject(new UploadFailed(xhr.response?.error, xhr.status))
    xhr.onerror = () => reject(new UploadFailed(undefined, 0))
    xhr.onabort = () => reject(signal.reason)
    signal.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(body)
  })
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(timer), reject(signal.reason)), { once: true })
  })

/** Phone connections drop; try a part again a couple of times before giving up. */
async function withRetries<T>(attempt: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await attempt()
    } catch (error) {
      const retryable = error instanceof UploadFailed && (error.status === 0 || error.status >= 500)
      if (!retryable || tries === 3 || signal.aborted) throw error
      await wait(tries * 2000, signal)
    }
  }
}

/**
 * Upload a file straight into R2, part by part, and return the media item it
 * became. On failure or cancel the parts are thrown away.
 */
export async function uploadDirect(file: File, onProgress: (sent: number) => void, signal: AbortSignal) {
  const { token, partSize, parts } = await postJson<{ token: string; partSize: number; parts: number }>(
    '/uploads/start',
    { name: file.name, type: mimeTypeOf(file), size: file.size },
    signal,
  )
  try {
    const done: Part[] = []
    for (let n = 1; n <= parts; n++) {
      const from = (n - 1) * partSize
      const body = file.slice(from, Math.min(from + partSize, file.size))
      done.push(await withRetries(() => sendPart(token, n, body, (sent) => onProgress(from + sent), signal), signal))
    }
    return await postJson<{ id: number; filename: string }>('/uploads/complete', { token, parts: done }, signal)
  } catch (error) {
    // Not tied to the signal: it has to go out after a cancel too.
    postJson('/uploads/abort', { token }).catch(() => {})
    throw error
  }
}
