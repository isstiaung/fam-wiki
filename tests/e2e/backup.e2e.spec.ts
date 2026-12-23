import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import { objectKeyOf } from '../../src/lib/backup/format.js'
import { saveDraft } from '../../src/lib/moderation.js'
import { storeThumbnail } from '../../src/lib/photos.js'
import config, { mediaBucket } from '../../src/payload.config.js'
import { backupSummary } from '../helpers/backupSummary'
import { removeRestoreNote, writeRestoreNote } from '../helpers/restoreNote'
import { ADMIN, BASE, MEMBER, signIn, signedIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`). Adds a few records of every kind the
// seed lacks (a file, comments with a reply, discussion, a pending edit, a
// never-published draft, photos with a thumbnail, an applied Tell the wiki
// submission, an article whose rich text points at records by id, accounts
// that aren't the dev seed's, and a photo whose file has gone from
// storage), and removes them afterwards. A person and a file are created
// first and deleted again, so the probe's ids have a gap and a restore that
// forgot to remap an id would point at the wrong record.

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))
const root = fileURLToPath(new URL('../..', import.meta.url))
const PROBE = 'Backupprobe'
/** Starts like a JPEG, which is all storeThumbnail checks. */
const THUMB = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('backup probe thumbnail'), Buffer.from([0xff, 0xd9])])
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
/** Accounts a real site would have (not the dev seed's, which a restore never creates). */
const OWNER = 'backup-probe-owner@example.com'
const PENDING = 'backup-probe-pending@example.com'
/** A media item whose file is missing from storage: a backup lists it, a restore goes on without it. */
const LOST = 'backup-probe-lost.png'

async function removeProbe() {
  const payload = await getPayload({ config })
  await payload.delete({ collection: 'tell-submissions', where: { title: { like: PROBE } } })
  await payload.delete({ collection: 'entries', where: { place: { like: PROBE } } })
  const people = await payload.find({ collection: 'people', where: { givenName: { like: PROBE } }, pagination: false, depth: 0, draft: true })
  const ids = people.docs.map((p) => p.id)
  if (ids.length) {
    await payload.delete({ collection: 'discussion-messages', where: { person: { in: ids } } })
    await payload.delete({ collection: 'entries', where: { subjects: { in: ids } } }) // takes its comments and files with it
    await payload.delete({ collection: 'articles', where: { person: { in: ids } } })
    await payload.delete({ collection: 'people', where: { id: { in: ids } } })
  }
  await payload.delete({ collection: 'media', where: { filename: { like: 'backup-probe' } } })
  await payload.delete({ collection: 'users', where: { email: { in: [OWNER, PENDING] } } })
}

async function addProbe() {
  const payload = await getPayload({ config })
  const member = (await payload.find({ collection: 'users', where: { email: { equals: MEMBER.email } } })).docs[0]
  const data = fs.readFileSync(fixture('photo.png'))
  // Deleted at the end: everything after them gets a new id in a restore.
  const gapPerson = await payload.create({ collection: 'people', data: { givenName: `${PROBE}gap`, gender: 'male', _status: 'published' } })
  const gapMedia = await payload.create({
    collection: 'media',
    data: { uploadedBy: member.id },
    file: { data, mimetype: 'image/png', name: 'backup-probe-gap.png', size: data.length },
  })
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

  // An article whose rich text points at records by id (as the admin editor's
  // upload and relationship blocks and internal links used to).
  const text = (value: string) => ({ type: 'text', text: value, version: 1, format: 0, detail: 0, mode: 'normal', style: '' })
  const block = { version: 1, format: '', indent: 0, direction: null as string | null }
  await payload.create({
    collection: 'articles',
    data: {
      person: person.id,
      _status: 'published',
      body: {
        root: {
          ...block,
          type: 'root',
          children: [
            {
              ...block,
              type: 'paragraph',
              children: [
                text(`${PROBE} article about `),
                { ...block, type: 'link', fields: { linkType: 'internal', doc: { relationTo: 'people', value: subject.id } }, children: [text('her')] },
              ],
            },
            { ...block, type: 'upload', relationTo: 'media', value: media.id, fields: null },
            { ...block, type: 'relationship', relationTo: 'people', value: subject.id },
          ],
        },
      } as never,
    },
  })

  // Accounts with roles and statuses to keep.
  await payload.create({ collection: 'users', data: { email: OWNER, role: 'admin', status: 'active', password: randomUUID() }, context: { trustedSetup: true } })
  await payload.create({ collection: 'users', data: { email: PENDING, role: 'member', status: 'pending', password: randomUUID() }, context: { trustedSetup: true } })

  // A published photo whose file has gone from storage.
  const lost = await payload.create({
    collection: 'media',
    data: { uploadedBy: member.id },
    file: { data, mimetype: 'image/png', name: LOST, size: data.length },
  })
  await mediaBucket.delete(objectKeyOf(lost))
  await payload.create({
    collection: 'entries',
    data: { type: 'photo', subjects: [person.id], media: [lost.id], place: `${PROBE} lost`, submittedBy: member.id, _status: 'published' },
  })

  await payload.delete({ collection: 'people', id: gapPerson.id })
  await payload.delete({ collection: 'media', id: gapMedia.id })
}

const run = (args: string[], env: Record<string, string>) =>
  execFileSync('pnpm', args, { cwd: root, env: { ...process.env, ...env }, stdio: 'pipe' }).toString()

/** What a command that should fail printed. */
function runFailing(args: string[], env: Record<string, string>) {
  try {
    run(args, env)
  } catch (error) {
    const { stdout, stderr } = error as { stdout: Buffer; stderr: Buffer }
    return `${stdout}${stderr}`
  }
  throw new Error(`${args.join(' ')} should have failed`)
}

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
      expect(log).toContain(`Created account ${OWNER} (admin)`)
      expect(log).toContain(`Created account ${PENDING} (member)`)
      // The dev seed's accounts never come across; their posts are credited to RESTORE_AS.
      expect(log).not.toContain(`Created account ${MEMBER.email}`)
      expect(log).toContain(`Account ${MEMBER.email} is a dev account`)
      // The photo whose file was gone: listed in the backup, warned about and skipped; everything else restored.
      expect(log).toContain(`The file ${LOST} isn’t in the backup`)
      expect(log).toMatch(/Skipped entries \d+: its media/)
      const copy = path.join(dir, 'copy.zip')
      run(['payload', 'run', 'scripts/backup.ts', copy], env)

      // Same people, links, posts, comments, history and files, with new ids.
      const before = await backupSummary(source)
      const after = await backupSummary(copy)
      expect(before.manifest.missing).toEqual([expect.objectContaining({ filename: LOST })])
      expect(after.manifest.missing).toEqual([])
      const withoutLost = <T>(rows: T[]) => rows.filter((r) => !String(r).includes(LOST) && !String(r).includes(`${PROBE} lost`))
      expect(after.summary).toEqual({ ...before.summary, entries: withoutLost(before.summary.entries), media: withoutLost(before.summary.media) })
      expect(before.summary.entries.join()).toContain(`${PROBE} lost`)

      // Ids really changed (the probe's came after a deleted person and file), and the article's rich text followed them.
      const probeId = (records: typeof before.records) => records.people.find((p) => p.givenName === PROBE)!.id
      expect(probeId(after.records)).not.toBe(probeId(before.records))
      const article = after.summary.articles.map((a) => JSON.parse(a)).find((a) => String(a[1]).startsWith(`${PROBE} article`))
      const subjectSlug = after.records.people.find((p) => p.givenName === `${PROBE}subject`)!.slug
      expect(article[3]).toEqual([
        ['link', 'people', subjectSlug],
        ['upload', 'media', 'backup-probe.png'],
        ['relationship', 'people', subjectSlug],
      ])

      // Accounts keep their role and status; RESTORE_AS is an admin who can sign in.
      const account = (email: string) => after.records.users.find((u) => u.email === email)
      expect(account(ADMIN.email)).toMatchObject({ role: 'admin', status: 'active' })
      expect(account(OWNER)).toMatchObject({ role: 'admin', status: 'active' })
      expect(account(PENDING)).toMatchObject({ role: 'member', status: 'pending' })
      expect(account(MEMBER.email)).toBeUndefined()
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

      // A restore that finished but left its note behind is never cleared, nor is one still running elsewhere.
      // One that stopped part-way (simulated: the note it keeps, gone quiet) can be: what it created goes,
      // accounts stay. Without a note, there's nothing to clear.
      expect(runFailing(['payload', 'run', 'scripts/restore.ts', 'clear'], env)).toContain('no unfinished restore')
      run(['payload', 'run', 'tests/helpers/markRestore.ts', 'finished'], env)
      expect(runFailing(['payload', 'run', 'scripts/restore.ts', 'clear'], env)).toContain('That restore finished')
      run(['payload', 'run', 'tests/helpers/markRestore.ts', 'running'], env)
      expect(runFailing(['payload', 'run', 'scripts/restore.ts', 'clear'], env)).toContain('still running')
      run(['payload', 'run', 'tests/helpers/markRestore.ts', 'stopped'], env)
      expect(run(['payload', 'run', 'scripts/restore.ts', 'clear'], env)).toContain('Removed what the unfinished restore had added')
      const cleared = path.join(dir, 'cleared.zip')
      run(['payload', 'run', 'scripts/backup.ts', cleared], env)
      const { manifest } = await backupSummary(cleared)
      expect(Object.entries(manifest.counts).filter(([key, n]) => key !== 'users' && n > 0)).toEqual([])
      expect(manifest.counts.users).toBeGreaterThanOrEqual(3)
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

      // Clearing is only for what an unfinished restore left: with no restore under way, the route refuses.
      const clear = await page.request.post(`${BASE}/backup/restore`, { data: { step: 'clear' }, headers: { Origin: BASE } })
      expect(clear.ok()).toBe(false)
      expect((await clear.json()).error).toMatch(/no unfinished restore/)
      expect((await payload.count({ collection: 'people', where: { givenName: { equals: PROBE } } })).totalDocs).toBe(1)

      // A restore still running in another tab: the page says to wait, offers nothing to clear, and the route
      // refuses to clear it or to start a second one.
      await writeRestoreNote(mediaBucket, payload, 'running')
      await page.reload()
      await expect(page.getByText(/is still running in another tab or on the command line/)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Clear the unfinished restore' })).toHaveCount(0)
      const busy = await page.request.post(`${BASE}/backup/restore`, { data: { step: 'clear' }, headers: { Origin: BASE } })
      expect((await busy.json()).error).toMatch(/still running/)

      // One that finished but left its note: just this site's content; clearing refuses and removes the note.
      await writeRestoreNote(mediaBucket, payload, 'finished')
      await page.reload()
      await expect(page.getByText(/This site already has content/)).toBeVisible()
      const finished = await page.request.post(`${BASE}/backup/restore`, { data: { step: 'clear' }, headers: { Origin: BASE } })
      expect((await finished.json()).error).toMatch(/That restore finished/)
      expect((await payload.count({ collection: 'people', where: { givenName: { equals: PROBE } } })).totalDocs).toBe(1)

      // One that stopped part-way: the page offers to clear it instead of restoring (not clicked: it would empty this site).
      await writeRestoreNote(mediaBucket, payload, 'stopped')
      await page.reload()
      await expect(page.getByText(/A restore started on .* stopped part-way/)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Clear the unfinished restore' })).toBeEnabled({ timeout: 15_000 })
      await expect(page.getByText(/This site already has content/)).toHaveCount(0)
    } finally {
      await removeRestoreNote(mediaBucket)
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a step from a restore that was cleared or replaced writes nothing', async ({ page }) => {
    const payload = await getPayload({ config })
    const email = 'e2e-stale-restore@family.example'
    const made = () => payload.count({ collection: 'users', where: { email: { equals: email } } }).then((r) => r.totalDocs)
    // What a tab left open on an old restore would send: its own restore id, and an admin account to create.
    const step = {
      step: 'users',
      createAccounts: true,
      users: [{ id: 9001, email, name: 'Stale restore', role: 'admin', status: 'active' }],
      state: { restoreId: 'a-restore-cleared-since', ids: {}, createdUsers: [] as number[], fallbackUser: 1, warnings: [] as string[] },
    }
    await page.goto(`${BASE}/login`)
    await signIn(page, ADMIN)
    await expect(page).toHaveURL(`${BASE}/`)
    try {
      // No restore under way at all.
      await removeRestoreNote(mediaBucket)
      const none = await page.request.post(`${BASE}/backup/restore`, { data: step, headers: { Origin: BASE } })
      expect(none.status()).toBe(409)
      expect((await none.json()).error).toMatch(/stopped or cleared/)
      expect(await made()).toBe(0)

      // Another restore has started since (its note has another id).
      await writeRestoreNote(mediaBucket, payload, 'running')
      const replaced = await page.request.post(`${BASE}/backup/restore`, { data: step, headers: { Origin: BASE } })
      expect(replaced.ok()).toBe(false)
      expect((await replaced.json()).error).toMatch(/stopped or cleared/)
      expect(await made()).toBe(0)
      // Nor does its undo remove anything: those ids may be the new restore's records by now.
      const bystander = await payload.create({ collection: 'people', data: { givenName: 'Stalerestore', gender: 'unknown', _status: 'published' }, depth: 0 })
      const undo = await page.request.post(`${BASE}/backup/restore`, {
        data: { step: 'undo', state: { ...step.state, ids: { people: { '1': bystander.id } } } },
        headers: { Origin: BASE },
      })
      expect(undo.ok()).toBe(false)
      expect(await payload.findByID({ collection: 'people', id: bystander.id, depth: 0, disableErrors: true })).not.toBeNull()

      // The same step from the restore the note belongs to goes through.
      const own = await page.request.post(`${BASE}/backup/restore`, {
        data: { ...step, state: { ...step.state, restoreId: 'test-running' } },
        headers: { Origin: BASE },
      })
      expect(own.ok()).toBe(true)
      expect(await made()).toBe(1)
    } finally {
      await removeRestoreNote(mediaBucket)
      await payload.delete({ collection: 'users', where: { email: { equals: email } } })
      await payload.delete({ collection: 'people', where: { givenName: { equals: 'Stalerestore' } } })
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
  // The import remembers the file's name for re-imports.
  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'import-sources', where: { name: { equals: 'E2E GEDCOM' } }, overrideAccess: true })
    await payload.delete({ collection: 'imports', where: { source: { equals: 'E2E GEDCOM' } }, overrideAccess: true })
  })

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
    await expect(form.getByRole('button', { name: 'Check' })).toBeEnabled()
    await form.getByLabel('Name for this file').fill('E2E GEDCOM')
    await form.locator('input[name=gedcom]').setInputFiles(fixture('import.ged'))
    await form.getByRole('button', { name: 'Check' }).click()
    await expect(form.getByText('Found 3 people, 2 parent links and 1 partnership.')).toBeVisible()
    await form.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(form.getByText('Done: 3 people added, 0 updated, 2 parent links and 1 partnership added.')).toBeVisible({ timeout: 30_000 })

    await page.goto(`${BASE}/people`)
    await page.getByRole('link', { name: /Gedcomc/ }).click()
    await expect(page.locator('section', { hasText: 'Parents' })).toContainText('Gedcoma')
    await expect(page.locator('section', { hasText: 'Parents' })).toContainText('Gedcomb')

    await page.goto(`${BASE}/admin/import`)
    await page.locator('tr', { hasText: '3 people added' }).first().getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByText('Removed 3 people and their links.')).toBeVisible({ timeout: 30_000 })
  })
})
