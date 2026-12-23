import type { Payload, PayloadRequest } from 'payload'
import { getSanitizedUploadFilename } from 'payload/shared'
import { describe, expect, it, vi } from 'vitest'

import {
  completeUpload,
  readTicket,
  signTicket,
  startUpload,
  uploadPart,
  UploadError,
  type Ticket,
} from '@/lib/directUpload'
import { freeUploadName, guardMediaNames, storedUploadName } from '@/lib/mediaNames'
import {
  DIRECT_UPLOAD_MAX,
  FORM_FILES_LIMIT,
  PART_SIZE,
  acceptedType,
  directUploadProblem,
  isThumbnailName,
  mediaResponseHeaders,
  plainMimeType,
  nextFilename,
  partLength,
  planParts,
  splitForForm,
  uploadName,
} from '@/lib/uploadRules'
import { saveUploads } from '@/lib/uploads'
import type { User } from '@/payload-types'
import { t } from './translator'

const MB = 1024 * 1024
const priya = { id: 2 } as User
const arjun = { id: 1 } as User
const SECRET = 'test-secret'

describe('planning parts', () => {
  it('cuts a file into equal parts with a shorter last one', () => {
    const size = 25 * MB + 1
    const plan = planParts(size)
    expect(plan).toEqual({ partSize: PART_SIZE, parts: 3 })
    expect([1, 2, 3].map((n) => partLength(size, plan, n))).toEqual([PART_SIZE, PART_SIZE, 5 * MB + 1])
    expect([1, 2, 3].reduce((sum, n) => sum + partLength(size, plan, n), 0)).toBe(size)
  })

  it('sends a small file as one part', () => {
    expect(planParts(1234)).toEqual({ partSize: PART_SIZE, parts: 1 })
    expect(partLength(1234, planParts(1234), 1)).toBe(1234)
  })

  it('has no part 0 or parts past the end', () => {
    const plan = planParts(25 * MB)
    expect(partLength(25 * MB, plan, 0)).toBe(0)
    expect(partLength(25 * MB, plan, 4)).toBe(0)
    expect(partLength(25 * MB, plan, 1.5)).toBe(0)
  })

  it('stays within R2’s limits up to the largest file', () => {
    // At least 5 MiB a part (but the last) and at most 10,000 parts.
    const plan = planParts(DIRECT_UPLOAD_MAX)
    expect(plan.partSize).toBeGreaterThanOrEqual(5 * MB)
    expect(plan.parts).toBeLessThanOrEqual(10_000)
    expect(plan.parts).toBe(205)
    // Each part request stays far below Workers' 100 MB body limit.
    expect(plan.partSize).toBeLessThan(100 * MB)
  })
})

describe('which files go with the form', () => {
  const file = (name: string, mb: number) => ({ name, size: mb * MB })

  it('keeps small files with the form and sends the rest directly', () => {
    const photo = file('photo.jpg', 3)
    const voice = file('voice.opus', 1)
    const video = file('video.mp4', 300)
    expect(splitForForm([video, photo, voice])).toEqual({ form: [photo, voice], direct: [video] })
  })

  it('fills the form smallest first, so photos and voice notes stay processable', () => {
    const files = [file('a.mp4', 20), file('b.jpg', 4), file('c.opus', 8), file('d.pdf', 15)]
    const { form, direct } = splitForForm(files)
    expect(form.map((f) => f.name)).toEqual(['b.jpg', 'c.opus'])
    expect(direct.map((f) => f.name)).toEqual(['a.mp4', 'd.pdf'])
    expect(form.reduce((sum, f) => sum + f.size, 0)).toBeLessThanOrEqual(FORM_FILES_LIMIT)
  })

  it('sends a file exactly at the limit with the form', () => {
    const exact = { name: 'x.mp4', size: FORM_FILES_LIMIT }
    expect(splitForForm([exact]).form).toEqual([exact])
    expect(splitForForm([{ ...exact, size: FORM_FILES_LIMIT + 1 }]).form).toEqual([])
  })
})

describe('checking a direct upload', () => {
  it('takes photos, audio, video and PDFs up to the limit', () => {
    expect(directUploadProblem({ name: 'v.mp4', type: 'video/mp4', size: 300 * MB })).toBeNull()
    expect(directUploadProblem({ name: 'paati.opus', type: '', size: 40 * MB })).toBeNull()
    expect(directUploadProblem({ name: 'scan.pdf', type: 'application/pdf', size: 40 * MB })).toBeNull()
    expect(directUploadProblem({ name: 'v.mov', type: 'video/quicktime', size: DIRECT_UPLOAD_MAX })).toBeNull()
  })

  it('refuses other types, and SVG or XML that only the server can check', () => {
    expect(directUploadProblem({ name: 'page.html', type: 'text/html', size: MB })).toBe('notAccepted')
    expect(directUploadProblem({ name: 'thing.bin', type: '', size: MB })).toBe('notAccepted')
    expect(directUploadProblem({ name: 'logo.svg', type: 'image/svg+xml', size: MB })).toBe('notAccepted')
    expect(directUploadProblem({ name: 'logo.svg', type: 'image/png', size: MB })).toBe('notAccepted')
  })

  it('refuses a type with a second type hidden in it', () => {
    // "image/png,text/html" as a Content-Type is text/html to a browser (the last type wins).
    for (const type of [
      'image/png,text/html',
      'image/png, text/html',
      'image/png text/html',
      'image/png\ntext/html',
      'video/mp4,image/svg+xml',
      'image/',
      'image/*',
      'image/png/html',
    ]) {
      expect(directUploadProblem({ name: 'x.png', type, size: MB }), type).toBe('notAccepted')
      expect(acceptedType(type), type).toBe(false)
    }
    // Parameters are dropped, not refused: phones send "audio/ogg; codecs=opus".
    expect(plainMimeType({ name: 'x.png', type: 'image/png;,text/html' })).toBe('image/png')
    expect(directUploadProblem({ name: 'v.ogg', type: 'audio/ogg; codecs=opus', size: MB })).toBeNull()
    expect(directUploadProblem({ name: 'v.3gp', type: 'video/3gpp', size: MB })).toBeNull()
    expect(directUploadProblem({ name: 'x.heic', type: 'IMAGE/HEIC', size: MB })).toBeNull()
  })

  it('never takes SVG or other XML, which can carry scripts and is served from our own address', () => {
    for (const type of ['image/svg+xml', 'image/svg+xml; charset=utf-8', 'IMAGE/SVG+XML', 'image/svg', 'application/xml', 'video/x+xml']) {
      expect(acceptedType(type), type).toBe(false)
    }
    for (const type of ['image/jpeg', 'image/heic', 'audio/ogg; codecs=opus', 'video/quicktime', 'application/pdf', 'audio/x-m4a', 'image/vnd.microsoft.icon']) {
      expect(acceptedType(type), type).toBe(true)
    }
  })

  it('refuses empty and oversized files', () => {
    expect(directUploadProblem({ name: 'v.mp4', type: 'video/mp4', size: 0 })).toBe('empty')
    expect(directUploadProblem({ name: 'v.mp4', type: 'video/mp4', size: Number.NaN })).toBe('empty')
    expect(directUploadProblem({ name: 'v.mp4', type: 'video/mp4', size: DIRECT_UPLOAD_MAX + 1 })).toBe('tooBig')
  })
})

describe('naming', () => {
  it('numbers a taken name the way Payload does', () => {
    expect(nextFilename('video.mp4')).toBe('video-1.mp4')
    expect(nextFilename('video-1.mp4')).toBe('video-2.mp4')
    expect(nextFilename('video-99.mp4')).toBe('video-100.mp4')
    expect(nextFilename('README')).toBe('README-1')
  })
})

const ticket: Ticket = {
  user: priya.id,
  uploadId: 'upload-1',
  objectKey: 'key-1',
  filename: 'video.mp4',
  mimeType: 'video/mp4',
  size: 25 * MB,
  expires: Date.now() + 60_000,
}

/** Media items by name, as the name checks ask about them: taken as a file or as a thumbnail. */
function namesInUse(names: { files?: string[]; thumbnails?: string[] }) {
  type Named = { or: [{ filename: { equals: string } }, { 'sizes.thumbnail.filename': { equals: string } }] }
  return vi.fn(async ({ where }: { where: Named | { and: [Named, unknown] } }) => {
    const name = ('and' in where ? where.and[0] : where).or[0].filename.equals
    return { totalDocs: names.files?.includes(name) || names.thumbnails?.includes(name) ? 1 : 0 }
  })
}

describe('thumbnail-shaped names', () => {
  it('renames an upload that would take a thumbnail’s name', () => {
    expect(uploadName('wedding-thumb-1a2b3c4d.jpg')).toBe('wedding-photo-1a2b3c4d.jpg')
    expect(uploadName('WEDDING-THUMB-1A2B3C4D.JPEG')).toBe('WEDDING-photo-1A2B3C4D.JPEG')
    expect(isThumbnailName('wedding-thumb-1a2b3c4d.jpg')).toBe(true)
    expect(isThumbnailName('wedding-photo-1a2b3c4d.jpg')).toBe(false)
  })

  it('leaves ordinary names alone', () => {
    expect(uploadName('wedding-thumb.jpg')).toBe('wedding-thumb.jpg')
    expect(uploadName('thumbs-up-12345678.png')).toBe('thumbs-up-12345678.png')
    for (const name of ['wedding.jpg', 'Paati’s 80th (1).JPG', 'voice note.opus', 'தாத்தா.png', 'wedding-thumb.jpg']) {
      expect(storedUploadName(name), name).toBe(getSanitizedUploadFilename(name))
    }
  })

  // Payload cleans a name before storing the file under it, so the rule has to hold for the cleaned name.
  it('holds for the name as Payload will store it, whatever is hidden in it', () => {
    const thumbnail = 'famphoto-thumb-34ed156d.jpg'
    const long = `${'a'.repeat(240)}-thumb-34ed156d`
    const disguised = [
      thumbnail,
      'famphoto-th?umb-34ed156d.jpg',
      'famphoto-thumb-34ed<156d.jpg',
      'famphoto-thumb-34ed156d".jpg',
      'famphoto-thumb-34ed156d.jpg?x=1',
      'famphoto-thumb-34ed156d.jpg#x',
      'famphoto-thumb-34ed156d .jpg',
      'famphoto-thumb-34ed156d..jpg',
      'famphoto-thumb-\u000134ed156d.jpg',
      'famphoto-thumb-\u008534ed156d.jpg',
      'photos/famphoto-thumb-34ed156d.jpg',
      'C:\\photos\\famphoto-thumb-34ed156d.jpg',
      'FAMPHOTO-THUMB-34ED156D.JPEG',
      // Cut at 255 bytes, the name ends in a space, which only a second cleaning strips.
      `${long} x.jpg`,
      `${long}?.jpg`,
    ]
    for (const name of disguised) {
      const stored = storedUploadName(name)
      // What Payload makes of the name we hand it (it cleans it again).
      const kept = getSanitizedUploadFilename(stored)
      expect(kept, name).toBe(stored)
      expect(isThumbnailName(kept), `${JSON.stringify(name)} → ${kept}`).toBe(false)
    }
    expect(storedUploadName('famphoto-th?umb-34ed156d.jpg')).toBe('famphoto-photo-34ed156d.jpg')
    // The old order (the rule first, then the cleaning) let it through.
    expect(isThumbnailName(getSanitizedUploadFilename(uploadName('famphoto-th?umb-34ed156d.jpg')))).toBe(true)
  })

  it('gives a name with nothing usable in it a plain one', () => {
    expect(storedUploadName('')).toBe('upload')
    expect(storedUploadName('???')).toBe('upload')
    expect(storedUploadName('..')).toBe('upload')
  })

  it('numbers a name that is taken, as a file or as a thumbnail, and never into a thumbnail’s shape', async () => {
    const payload = { count: namesInUse({ files: ['a.jpg', 'a-1.jpg', 'b-thumb-9999999.jpg'], thumbnails: ['c-photo-1a2b3c4d.jpg'] }) }
    const free = (name: string) => freeUploadName(payload as unknown as Payload, name)
    expect(await free('new.jpg')).toBe('new.jpg')
    expect(await free('a.jpg')).toBe('a-2.jpg')
    // Numbering "…-thumb-9999999" gives eight digits, a thumbnail's shape.
    expect(await free('b-thumb-9999999.jpg')).toBe('b-photo-10000000.jpg')
    expect(await free('c-thumb-1a2b3c4d.jpg')).toBe('c-photo-1a2b3c4d-1.jpg')
  })
})

describe('Media’s check on names, whichever way the write came', () => {
  const guard = (
    data: Record<string, unknown>,
    { file = false, originalDoc, files = ['taken.jpg'], thumbnails = ['p-thumb-1a2b3c4d.jpg'] }: {
      file?: boolean
      originalDoc?: Record<string, unknown>
      files?: string[]
      thumbnails?: string[]
    } = {},
  ) => {
    const count = namesInUse({ files, thumbnails })
    const req = { file: file ? { name: 'x' } : undefined, payload: { count }, context: {} } as unknown as PayloadRequest
    const run = async () => (await guardMediaNames({ data, originalDoc, req, operation: originalDoc ? 'update' : 'create' } as never)) as typeof data
    return { run, count }
  }

  it('renames a file Payload is about to store under a thumbnail’s name, or a taken one', async () => {
    expect((await guard({ filename: 'p-thumb-1a2b3c4d.jpg' }, { file: true }).run()).filename).toBe('p-photo-1a2b3c4d.jpg')
    expect((await guard({ filename: 'q-thumb-9f8e7d6c.jpg' }, { file: true }).run()).filename).toBe('q-photo-9f8e7d6c.jpg')
    expect((await guard({ filename: 'taken.jpg' }, { file: true }).run()).filename).toBe('taken-1.jpg')
    expect((await guard({ filename: 'fine.jpg' }, { file: true }).run()).filename).toBe('fine.jpg')
  })

  it('refuses a name that is only being recorded (a direct upload, a restore, an edit) when it breaks the rules', async () => {
    await expect(guard({ filename: 'q-thumb-9f8e7d6c.jpg' }).run()).rejects.toThrow()
    await expect(guard({ filename: 'p-thumb-1a2b3c4d.jpg' }).run()).rejects.toThrow()
    await expect(guard({ filename: 'taken.jpg' }).run()).rejects.toThrow()
    await expect(guard({ filename: 'taken.jpg' }, { originalDoc: { id: 7, filename: 'mine.jpg' } }).run()).rejects.toThrow()
    expect((await guard({ filename: 'video.mp4' }).run()).filename).toBe('video.mp4')
  })

  it('takes a thumbnail only under a thumbnail’s name that nothing else has', async () => {
    const sizes = (filename: string) => ({ sizes: { thumbnail: { filename } } })
    const photo = { id: 7, filename: 'mine.jpg' }
    await expect(guard(sizes('mine-thumb-0a1b2c3d.jpg'), { originalDoc: photo }).run()).resolves.toBeTruthy()
    // Someone else's file (deleting this item would delete it), someone else's thumbnail, a name of the wrong shape.
    await expect(guard(sizes('taken.jpg'), { originalDoc: photo }).run()).rejects.toThrow()
    await expect(guard(sizes('p-thumb-1a2b3c4d.jpg'), { originalDoc: photo }).run()).rejects.toThrow()
    await expect(guard(sizes('mine-small.jpg'), { originalDoc: photo }).run()).rejects.toThrow()
  })

  it('asks nothing about names an edit doesn’t change', async () => {
    const photo = { id: 7, filename: 'mine.jpg', sizes: { thumbnail: { filename: 'mine-thumb-0a1b2c3d.jpg' } } }
    for (const data of [{ alt: 'Paati' }, { filename: 'mine.jpg', sizes: { thumbnail: { filename: 'mine-thumb-0a1b2c3d.jpg' } } }, { sizes: {} }]) {
      const { run, count } = guard(data, { originalDoc: photo })
      await run()
      expect(count).not.toHaveBeenCalled()
    }
  })
})

describe('tickets', () => {
  it('round-trips for the member who started the upload', () => {
    expect(readTicket(signTicket(ticket, SECRET), SECRET, priya, t)).toEqual(ticket)
  })

  it('refuses someone else’s, an expired one and a tampered one', () => {
    const token = signTicket(ticket, SECRET)
    expect(() => readTicket(token, SECRET, arjun, t)).toThrow(expect.objectContaining({ status: 403 }))
    expect(() => readTicket(token, SECRET, priya, t, ticket.expires)).toThrow(expect.objectContaining({ status: 410 }))

    const bigger = Buffer.from(JSON.stringify({ ...ticket, size: 2 * ticket.size })).toString('base64url')
    expect(() => readTicket(`${bigger}.${token.split('.')[1]}`, SECRET, priya, t)).toThrow(UploadError)
    expect(() => readTicket(signTicket(ticket, 'other-secret'), SECRET, priya, t)).toThrow(UploadError)
    expect(() => readTicket(`${token}.x`, SECRET, priya, t)).toThrow(UploadError)
    expect(() => readTicket(undefined, SECRET, priya, t)).toThrow(UploadError)
  })
})

function fakes({ taken = [] as string[], completeSize = ticket.size, createFails = false } = {}) {
  const multipart = {
    uploadPart: vi.fn(async (partNumber: number) => ({ partNumber, etag: `etag-${partNumber}` })),
    complete: vi.fn(async () => ({ size: completeSize })),
    abort: vi.fn(async () => {}),
  }
  const bucket = {
    createMultipartUpload: vi.fn(async (key: string) => ({ key, uploadId: 'upload-1' })),
    resumeMultipartUpload: vi.fn(() => multipart),
  }
  const payload = {
    secret: SECRET,
    count: namesInUse({ files: taken }),
    create: vi.fn(async () => {
      if (createFails) throw new Error('filename taken')
      return { id: 42 }
    }),
    delete: vi.fn(async () => ({})),
    find: vi.fn(async () => ({ docs: [] })),
    logger: { error: vi.fn() },
  }
  return { bucket: bucket as never, multipart, payload: payload as unknown as Payload & typeof payload, rawBucket: bucket }
}

describe('a direct upload, end to end with a fake bucket', () => {
  it('starts under a fresh folder with a free filename', async () => {
    const { bucket, payload, rawBucket } = fakes({ taken: ['video.mp4'] })
    const started = await startUpload(payload, bucket, priya, { name: 'video.mp4', type: 'video/mp4', size: 25 * MB }, t)
    expect(started).toMatchObject({ partSize: PART_SIZE, parts: 3 })
    const [key, options] = rawBucket.createMultipartUpload.mock.calls[0] as unknown as [string, object]
    expect(key).toMatch(/^[0-9a-f-]{36}\/video-1\.mp4$/)
    expect(options).toEqual({ httpMetadata: { contentType: 'video/mp4' } })
    const read = readTicket(started.token, SECRET, priya, t)
    expect(read).toMatchObject({ filename: 'video-1.mp4', size: 25 * MB, user: priya.id })
    expect(key).toBe(`${read.objectKey}/${read.filename}`)
  })

  it('never starts under a thumbnail’s name, however it is disguised', async () => {
    const { bucket, payload, rawBucket } = fakes()
    for (const name of ['famphoto-th?umb-34ed156d.jpg', 'famphoto-thumb-34ed156d.jpg?x', 'famphoto-thumb-34ed156d.jpg']) {
      const started = await startUpload(payload, bucket, priya, { name, type: 'image/jpeg', size: MB }, t)
      expect(readTicket(started.token, SECRET, priya, t).filename, name).toBe('famphoto-photo-34ed156d.jpg')
    }
    expect(rawBucket.createMultipartUpload.mock.calls.map(([key]) => String(key).split('/')[1])).toEqual(Array(3).fill('famphoto-photo-34ed156d.jpg'))
  })

  it('refuses what the rules refuse before touching R2', async () => {
    const { bucket, payload, rawBucket } = fakes()
    await expect(startUpload(payload, bucket, priya, { name: 'a.html', type: 'text/html', size: MB }, t)).rejects.toMatchObject({
      status: 415,
      message: 'a.html: only photos, audio, video and PDFs can be added.',
    })
    await expect(
      startUpload(payload, bucket, priya, { name: 'a.mp4', type: 'video/mp4', size: DIRECT_UPLOAD_MAX + 1 }, t),
    ).rejects.toMatchObject({ status: 413, message: 'a.mp4 is too big: files can be up to 2 GB.' })
    expect(rawBucket.createMultipartUpload).not.toHaveBeenCalled()
  })

  it('stores only parts of the planned size', async () => {
    const { bucket, multipart } = fakes()
    await expect(uploadPart(bucket, ticket, 1, new ArrayBuffer(MB), t)).rejects.toMatchObject({ status: 400 })
    await expect(uploadPart(bucket, ticket, 4, new ArrayBuffer(MB), t)).rejects.toMatchObject({ status: 400 })
    expect(await uploadPart(bucket, ticket, 3, new ArrayBuffer(5 * MB), t)).toEqual({ partNumber: 3, etag: 'etag-3' })
    expect(multipart.uploadPart).toHaveBeenCalledTimes(1)
  })

  const parts = [1, 2, 3].map((n) => ({ partNumber: n, etag: `etag-${n}` }))

  it('files the finished object as Media without a file', async () => {
    const { bucket, payload, multipart } = fakes()
    expect(await completeUpload(payload, bucket, priya, ticket, parts, t)).toEqual({ id: 42, filename: 'video.mp4' })
    expect(payload.create).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'media',
        data: { uploadedBy: priya.id, filename: 'video.mp4', mimeType: 'video/mp4', filesize: 25 * MB, _objectKey: 'key-1' },
        context: { directUpload: true },
      }),
    )
    expect(payload.create.mock.calls[0]).not.toHaveProperty('0.file')
    expect(multipart.complete).toHaveBeenCalledWith(parts)
  })

  it('needs every part, in order', async () => {
    const { bucket, payload } = fakes()
    await expect(completeUpload(payload, bucket, priya, ticket, parts.slice(1), t)).rejects.toMatchObject({ status: 400 })
    await expect(completeUpload(payload, bucket, priya, ticket, [parts[1], parts[0], parts[2]], t)).rejects.toThrow()
    await expect(completeUpload(payload, bucket, priya, ticket, 'nope', t)).rejects.toThrow()
    expect(payload.create).not.toHaveBeenCalled()
  })

  it('throws the parts away if the media item can’t be made', async () => {
    const { bucket, payload, multipart } = fakes({ createFails: true })
    await expect(completeUpload(payload, bucket, priya, ticket, parts, t)).rejects.toThrow('filename taken')
    expect(multipart.abort).toHaveBeenCalled()
    expect(multipart.complete).not.toHaveBeenCalled()
  })

  it('removes the media item again if R2 ends up with the wrong size', async () => {
    const { bucket, payload } = fakes({ completeSize: 5 })
    await expect(completeUpload(payload, bucket, priya, ticket, parts, t)).rejects.toMatchObject({ status: 400 })
    expect(payload.delete).toHaveBeenCalledWith({ collection: 'media', id: 42 })
  })
})

describe('files sent with a form', () => {
  const file = (name: string, type: string) => ({ name, type, size: 6, arrayBuffer: async () => new ArrayBuffer(6) }) as unknown as File

  it('refuses a smuggled type before storing anything', async () => {
    const { payload } = fakes()
    await expect(saveUploads(payload, priya, [file('ok.png', 'image/png'), file('x.png', 'image/png,text/html')], t)).rejects.toThrow(
      'x.png: only photos, audio, video and PDFs can be added.',
    )
    await expect(saveUploads(payload, priya, [file('logo.svg', 'image/svg+xml')], t)).rejects.toThrow('logo.svg')
    expect(payload.create).not.toHaveBeenCalled()
  })

  it('stores a file under its plain type', async () => {
    const { payload } = fakes()
    await saveUploads(payload, priya, [file('paati.ogg', 'audio/ogg; codecs=opus')], t, { tidy: false })
    expect(payload.create).toHaveBeenCalledWith(expect.objectContaining({ file: expect.objectContaining({ mimetype: 'audio/ogg', name: 'paati.ogg' }) }))
  })

  it('hands Payload the name as it will be stored, so a stripped character can’t hide a thumbnail’s name', async () => {
    const { payload } = fakes()
    await saveUploads(payload, priya, [file('famphoto-th?umb-34ed156d.jpg', 'image/jpeg')], t, { tidy: false })
    expect(payload.create).toHaveBeenCalledWith(expect.objectContaining({ file: expect.objectContaining({ name: 'famphoto-photo-34ed156d.jpg' }) }))
  })
})

describe('how media files are served', () => {
  const served = (type: string | null) => {
    const headers = new Headers(type ? { 'Content-Type': type } : {})
    return mediaResponseHeaders({ headers })
  }

  it('never lets the browser guess a type, and runs no script from a file', () => {
    for (const type of ['image/jpeg', 'video/mp4', 'audio/ogg', 'application/pdf', 'text/html', 'image/svg+xml', null]) {
      const headers = served(type)
      expect(headers.get('X-Content-Type-Options'), String(type)).toBe('nosniff')
      expect(headers.get('Content-Security-Policy'), String(type)).toMatch(/default-src 'none'|script-src 'none'/)
    }
  })

  it('lets photos, audio and video load only themselves, and PDFs open in the browser’s viewer', () => {
    for (const type of ['image/jpeg', 'video/mp4', 'audio/ogg; codecs=opus']) {
      const csp = served(type).get('Content-Security-Policy')!
      expect(csp).toContain("default-src 'none'")
      expect(csp).toContain("media-src 'self'")
      // Sandboxed, a file opened in its own tab doesn't play (Chromium) or has no controls (Safari).
      expect(csp).not.toContain('sandbox')
    }
    const pdf = served('application/pdf')
    expect(pdf.get('Content-Security-Policy')).toContain("script-src 'none'")
    expect(pdf.get('Content-Security-Policy')).not.toContain('sandbox')
    expect(pdf.get('Content-Disposition')).toBeNull()
  })

  it('offers anything else as a download, never as a page', () => {
    for (const type of ['text/html', 'image/svg+xml', 'image/png,text/html', 'application/xhtml+xml', null]) {
      const headers = served(type)
      expect(headers.get('Content-Disposition'), String(type)).toBe('attachment')
      expect(headers.get('Content-Security-Policy'), String(type)).toMatch(/(^|; )sandbox($|;)/)
    }
    expect(served('image/jpeg').get('Content-Disposition')).toBeNull()
  })
})
