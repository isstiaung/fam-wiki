import { expect, test } from '@playwright/test'

import { BASE, MEMBER, signedIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`). Nothing is uploaded: this only checks the
// file the form would send.

test('big phone photos are shrunk in the browser before upload', async ({ browser }) => {
  const page = await signedIn(browser, MEMBER)
  await page.goto(`${BASE}/add`)

  // A noisy 4000×3000 JPEG compresses badly, like a real phone photo.
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 4000
    canvas.height = 3000
    const context = canvas.getContext('2d')!
    const image = context.createImageData(canvas.width, canvas.height)
    for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : Math.random() * 255
    context.putImageData(image, 0, 0)
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.95))
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(binary)
  })
  const photo = Buffer.from(base64, 'base64')
  expect(photo.length).toBeGreaterThan(5 * 1024 * 1024)

  const input = page.locator('input[name=files]')
  await input.setInputFiles({ name: 'IMG_1234.JPG', mimeType: 'image/jpeg', buffer: photo })
  await expect.poll(() => input.evaluate((el: HTMLInputElement) => el.files?.[0]?.name)).toBe('IMG_1234.jpg')

  const sent = await input.evaluate(async (el: HTMLInputElement) => {
    const file = el.files![0]
    const bitmap = await createImageBitmap(file)
    return { type: file.type, size: file.size, width: bitmap.width, height: bitmap.height }
  })
  expect(sent).toMatchObject({ type: 'image/jpeg', width: 2560, height: 1920 })
  expect(sent.size).toBeLessThan(5 * 1024 * 1024) // Claude's image limit
})
