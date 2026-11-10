import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import { saveDraft } from '../../src/lib/moderation.js'
import { storeThumbnail } from '../../src/lib/photos.js'
import config, { mediaBucket } from '../../src/payload.config.js'
import { backupSummary } from '../helpers/backupSummary'
import { ADMIN, BASE, MEMBER, signIn, signedIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`). Adds a few records of every kind the
// seed lacks (a file, comments with a reply, discussion, a pending edit, a
// never-published draft, photos with a thumbnail and an applied Tell the
// wiki submission), and removes them afterwards.

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))
const root = fileURLToPath(new URL('../..', import.meta.url))
const PROBE = 'Backupprobe'
/** Starts like a JPEG, which is all storeThumbnail checks. */
const THUMB = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('backup probe thumbnail'), Buffer.from([0xff, 0xd9])])
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

async function removeProbe() {
  const payload = await getPayload({ config })
  await payload.delete({ collection: 'tell-submissions', where: { title: { like: PROBE } } })
  await payload.delete({ collection: 'entries', where: { place: { like: PROBE } } })
  const people = await payload.find({ collection: 'people', where: { givenName: { like: PROBE } }, pagination: false, depth: 0, draft: true })
  const ids = people.docs.map((p) => p.id)
  if (ids.length) {
    await payload.delete({ collection: 'discussion-messages', where: { person: { in: ids } } })
    await payload.delete({ collection: 'entries', where: { subjects: { in: ids } } }) // takes its comments and files with it
    await payload.delete({ collection: 'people', where: { id: { in: ids } } })
  }
  await payload.delete({ collection: 'media', where: { filename: { like: 'backup-probe' } } })
}

async function addProbe() {
  const payload = await getPayload({ config })
  const member = (await payload.find({ collection: 'users', where: { email: { equals: MEMBER.email } } })).docs[0]
  const data = fs.readFileSync(fixture('photo.png'))
  const media = await payload.create({
    collection: 'media',
    data: { alt: 'A probe photo', uploadedBy: member.id, extractedText: 'Text Claude read', transcript: 'As heard' },
    file: { data, mimetype: 'image/png', name: 'backup-probe.png', size: data.length },
  })
  const person = await payload.create({
    collection: 'people',
    data: { givenName: PROBE, gender: 'female', photo: media.id, _status: 'published' },
  })
  const entry = await payload.create({
    collection: 'entries',
    data: { type: 'news', body: `${PROBE} news`, subjects: [person.id], media: [media.id], submittedBy: member.id, _status: 'published' },
  })
  const first = await payload.create({ collection: 'comments', data: { entry: entry.id, author: member.id, body: `${PROBE} comment` } })
  await payload.create({ collection: 'comments', data: { entry: entry.id, author: member.id, body: `${PROBE} reply`, parent: first.id } })
  await payload.create({ collection: 'discussion-messages', data: { person: person.id, author: member.id, body: `${PROBE} talk` } })
  // Waiting for review: an edit to a live person, and a person never published.
  await saveDraft(payload, 'people', member, { occupation: `${PROBE} pending edit` }, person.id)
  await saveDraft(payload, 'people', member, { givenName: `${PROBE}draft`, gender: 'male' })

  // A tagged photo with a place and a browser-made thumbnail, and one nobody is tagged in yet.
  const photo = await payload.create({
    collection: 'media',
    data: { uploadedBy: member.id },
    file: { data, mimetype: 'image/png', name: 'backup-probe-photo.png', size: data.length },
  })
  expect(await storeThumbnail(payload, mediaBucket, photo, new Uint8Array(THUMB), { width: 4, height: 3 })).toBe(true)
  await payload.create({
    collection: 'entries',
    data: { type: 'photo', subjects: [person.id], media: [photo.id], place: `${PROBE} Madurai`, body: `${PROBE} photo`, submittedBy: member.id, _status: 'published' },
  })
  const untagged = await payload.create({
    collection: 'media',
    data: { uploadedBy: member.id },
    file: { data, mimetype: 'image/png', name: 'backup-probe-untagged.png', size: data.length },
  })
  await payload.create({
    collection: 'entries',
    data: { type: 'photo', subjects: [], media: [untagged.id], place: `${PROBE} untagged`, submittedBy: member.id, _status: 'draft' },
    draft: true,
  })

  // An applied Tell the wiki submission: it created one person and changed another.
  const admin = (await payload.find({ collection: 'users', where: { email: { equals: ADMIN.email } } })).docs[0]
  const changeSet = `tell-${randomUUID()}`
  await payload.create({ collection: 'people', data: { givenName: `${PROBE}told`, gender: 'male', changeSet, _status: 'published' } })
  const subject = await payload.create({
    collection: 'people',
    data: { givenName: `${PROBE}subject`, gender: 'female', nativePlace: 'Madurai', _status: 'published' },
  })
  const proposed = (ref: string, existingId: number | null) => ({
    ref,
    existingId,
    matchConfidence: existingId ? 'high' : null,
    matchReason: null as string | null,
    givenName: ref,
    familyName: null as string | null,
    gender: 'female',
    quote: ref,
    uncertain: null as string | null,
  })
  await payload.create({
    collection: 'tell-submissions',
    data: {
      title: `${PROBE} telling`,
      status: 'applied',
      text: `${PROBE} notes`,
      source: media.id,
      about: [subject.id],
      toldBy: person.id,
      proposal: { summary: 'Notes', people: [proposed('p1', subject.id), proposed('p2', null)], facts: [], parentLinks: [], partnerships: [], stories: [] },
      changeSet,
      applied: {
        changeSet,
        counts: { people: 1, parentLinks: 0, partnerships: 0, updated: 1, entries: 0, articles: 0 },
        updated: [{ collection: 'people', id: subject.id, before: { nativePlace: null }, after: { nativePlace: 'Madurai' } }],
      },
      createdBy: admin.id,
    },
  })
}

const run = (args: string[], env: Record<string, string>) =>
  execFileSync('pnpm', args, { cwd: root, env: { ...process.env, ...env }, stdio: 'pipe' }).toString()

test.describe('Backup and restore', () => {
  test.beforeAll(async () => {
    await removeProbe()
    await addProbe()
  })
  test.afterAll(removeProbe)

  test('a backup downloaded from the admin page restores into an empty site', async ({ page }) => {
    test.setTimeout(240_000)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-wiki-restore-'))
    try {
      await page.goto(`${BASE}/login?redirect=%2Fadmin%2Fbackup`)
      await signIn(page, ADMIN)
      await expect(page).toHaveURL(`${BASE}/admin/backup`, { timeout: 30_000 })
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name: 'Download backup (.zip)' }).click(),
      ])
      expect(download.suggestedFilename()).toMatch(/^family-wiki-backup-\d{4}-\d{2}-\d{2}\.zip$/)
      const source = path.join(dir, 'source.zip')
      await download.saveAs(source)

      // A fresh, empty database and bucket in their own folder.
      const env = { LOCAL_STATE_PATH: path.join(dir, 'state'), RESTORE_AS: ADMIN.email, RESTORE_ACCOUNTS: 'yes' }
      run(['payload', 'migrate'], env)
      const log = run(['payload', 'run', 'scripts/restore.ts', source], env)
      expect(log).toContain(`Created account ${MEMBER.email} (member)`)
      const copy = path.join(dir, 'copy.zip')
      run(['payload', 'run', 'scripts/backup.ts', copy], env)

      // Same people, links, posts, comments, history and files, with new ids.
      const before = await backupSummary(source)
      const after = await backupSummary(copy)
      expect(after.summary).toEqual(before.summary)
      expect(before.summary.people.join()).toContain(PROBE)
      expect(before.summary.people.join()).toContain(`${PROBE}draft`)
      expect(before.summary.versions.join()).toContain(`${PROBE} pending edit`)
      expect(before.summary.comments.join()).toContain(`${PROBE} reply`)
      expect(after.summary.files['backup-probe.png']).toBe(sha(fs.readFileSync(fixture('photo.png'))))
      const media = after.records.media.find((m) => m.filename === 'backup-probe.png')!
      expect(media).toMatchObject({ alt: 'A probe photo', extractedText: 'Text Claude read', transcript: 'As heard' })

      // The thumbnail comes back under its own name, next to its photo, with its size details.
      const photo = after.records.media.find((m) => m.filename === 'backup-probe-photo.png') as unknown as { sizes: { thumbnail: Record<string, unknown> } }
      expect(photo.sizes.thumbnail).toMatchObject({ mimeType: 'image/jpeg', filesize: THUMB.length, width: 4, height: 3 })
      expect(photo.sizes.thumbnail.filename).toMatch(/^backup-probe-photo-thumb-[0-9a-f]{8}\.jpg$/)
      expect(after.summary.files[photo.sizes.thumbnail.filename as string]).toBe(sha(THUMB))
      expect(after.summary.entries.join()).toContain(`${PROBE} Madurai`)
      expect(after.summary.entries.join()).toContain(`${PROBE} untagged`)

      // The submission's Undo and matches point at the restored people.
      const tell = after.summary.tell.map((s) => JSON.parse(s)).find((s) => s.title === `${PROBE} telling`)
      const subjectSlug = after.records.people.find((p) => p.givenName === `${PROBE}subject`)!.slug
      expect(tell).toMatchObject({
        status: 'applied',
        source: 'backup-probe.png',
        about: [subjectSlug],
        createdBy: ADMIN.email,
        applied: { updated: [['people', subjectSlug, { nativePlace: null }, { nativePlace: 'Madurai' }]] },
        matches: [subjectSlug, null],
      })
      const told = after.records.people.find((p) => p.givenName === `${PROBE}told`)!
      expect(told.changeSet).toBe(tell.changeSet)
      expect(tell.changeSet).toMatch(/^tell-/)

      // Accounts come across without passwords or sessions.
      const users = before.records.users
      expect(users.length).toBeGreaterThanOrEqual(2)
      for (const u of users) expect(Object.keys(u).sort()).not.toEqual(expect.arrayContaining(['hash', 'salt', 'sessions']))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a site with content refuses a restore', async ({ page }) => {
    const payload = await getPayload({ config })
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-wiki-backup-'))
    const file = path.join(dir, 'backup.zip')
    try {
      run(['payload', 'run', 'scripts/backup.ts', file], {})
      await page.goto(`${BASE}/login?redirect=%2Fadmin%2Fbackup`)
      await signIn(page, ADMIN)
      await expect(page).toHaveURL(`${BASE}/admin/backup`, { timeout: 30_000 })
      await expect(page.getByText(/This site already has content/)).toBeVisible()
      const input = page.locator('input[name=backup]')
      await expect(input).toBeEnabled({ timeout: 15_000 }) // hydrated
      await input.setInputFiles(file)
      await expect(page.getByText(/^Backup from .*people/)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Restore' })).toBeDisabled()

      // The restore route says no too, whatever the page shows.
      const response = await page.request.post(`${BASE}/backup/restore`, { data: { step: 'start' }, headers: { Origin: BASE } })
      expect(response.status()).toBe(409)
      expect((await response.json()).error).toMatch(/already has content/)
      expect((await payload.count({ collection: 'people', where: { givenName: { equals: PROBE } } })).totalDocs).toBe(1)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('only admins can download or restore a backup', async ({ browser }) => {
    const page = await signedIn(browser, MEMBER)
    expect((await page.request.get(`${BASE}/backup/download`, { headers: { Origin: BASE } })).status()).toBe(403)
    expect((await page.request.post(`${BASE}/backup/restore`, { data: { step: 'start' }, headers: { Origin: BASE } })).status()).toBe(403)
    await page.goto(`${BASE}/admin/backup`)
    await expect(page.getByText('Download backup (.zip)')).toHaveCount(0)
    await page.context().close()
  })
})

test.describe('GEDCOM', () => {
  test('a member downloads the tree without hidden relationships or living people’s details', async ({ browser }) => {
    const page = await signedIn(browser, MEMBER)
    await page.goto(`${BASE}/tree`)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Download the tree as a GEDCOM file' }).click(),
    ])
    const text = fs.readFileSync(await download.path(), 'utf8')
    expect(text).toMatch(/^0 HEAD/)
    expect(text).toContain('2 VERS 5.5.1')
    expect(text).toContain('1 NAME Venkatesan //')
    expect(text).toContain('2 NICK Thatha')
    // Usha's divorce and Bala's adoption are admin-only.
    expect(text).not.toMatch(/\bDIV\b|_FREL|_MREL|PEDI/)
    await page.context().close()

    const admin = await signedIn(browser, ADMIN)
    const full = await (await admin.request.get(`${BASE}/export/gedcom`, { headers: { Origin: BASE } })).text()
    expect(full).toMatch(/\bDIV\b/)
    expect(full).toMatch(/_FREL Adopted|PEDI adopted/)
    await admin.context().close()
  })

  test('an admin checks, imports and undoes a GEDCOM file', async ({ page }) => {
    await page.goto(`${BASE}/login?redirect=%2Fadmin%2Fimport`)
    await signIn(page, ADMIN)
    await expect(page).toHaveURL(`${BASE}/admin/import`, { timeout: 30_000 })
    const form = page.locator('form', { has: page.locator('input[name=gedcom]') })
    await form.locator('input[name=gedcom]').setInputFiles(fixture('import.ged'))
    await form.getByRole('button', { name: 'Check' }).click()
    await expect(form.getByText('Found 3 people, 2 parent links and 1 partnership.')).toBeVisible()
    await form.getByRole('button', { name: 'Import' }).click()
    await expect(form.getByText('Imported 3 people, 2 parent links and 1 partnership.')).toBeVisible()

    await page.goto(`${BASE}/people`)
    await page.getByRole('link', { name: /Gedcomc/ }).click()
    await expect(page.locator('section', { hasText: 'Parents' })).toContainText('Gedcoma')
    await expect(page.locator('section', { hasText: 'Parents' })).toContainText('Gedcomb')

    await page.goto(`${BASE}/admin/import`)
    await page.locator('tr', { hasText: '3 people' }).first().getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByText('Removed 3 people and their links.')).toBeVisible()
  })
})
