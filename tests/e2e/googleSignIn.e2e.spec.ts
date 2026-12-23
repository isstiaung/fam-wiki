import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'
import { getPayload, type Payload } from 'payload'

import config from '../../src/payload.config.js'
import type { User } from '../../src/payload-types.js'
import { account, passwordOpens, signInWithGoogle } from '../helpers/google'
import { ADMIN, BASE } from '../helpers/session'

// Needs the dev seed (`pnpm seed`). No browser and no Google: the plugin's
// real callback endpoint runs in this process against the dev database, with
// only the two requests to Google (the code exchange and userinfo) stubbed
// (tests/helpers/google.ts).

const OWNER = 'e2e-owner@family.example'
const STRANGER = 'e2e-stranger@family.example'
const INVITED = 'e2e-invited@family.example'
const EMAILS = [OWNER, STRANGER, INVITED]

const root = fileURLToPath(new URL('../..', import.meta.url))

/** An account as something other than a Google sign-in or an admin left it: a restore, or older code. */
const leftBehind = (payload: Payload, data: { email: string; password: string; status: 'pending' | 'active'; role?: 'admin' | 'member' }) =>
  payload.create({ collection: 'users', data: { role: 'member', ...data }, context: { trustedSetup: true } })

/** Give an account a live session and a password-reset token, as whoever held it before might have. */
async function plantSessionAndResetToken(payload: Payload, id: number) {
  const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString()
  await payload.update({
    collection: 'users',
    id,
    data: {
      sessions: [{ id: 'planted-session', createdAt: new Date().toISOString(), expiresAt: soon }],
      resetPasswordToken: 'planted-reset-token',
      resetPasswordExpiration: soon,
    } as never,
  })
  const row = (await payload.findByID({ collection: 'users', id, depth: 0, showHiddenFields: true })) as unknown as {
    sessions: { id: string }[]
    resetPasswordToken: string
  }
  expect(row.sessions.map((s) => s.id)).toEqual(['planted-session'])
  expect(row.resetPasswordToken).toBe('planted-reset-token')
}

async function cleanUp() {
  const payload = await getPayload({ config })
  await payload.delete({ collection: 'users', where: { email: { in: EMAILS } } })
}

test.describe('Google sign-in, through the plugin’s callback', () => {
  const before = process.env.BOOTSTRAP_ADMIN_EMAIL

  test.beforeEach(async () => {
    await cleanUp()
    process.env.BOOTSTRAP_ADMIN_EMAIL = OWNER
  })
  test.afterAll(async () => {
    await cleanUp()
    if (before === undefined) delete process.env.BOOTSTRAP_ADMIN_EMAIL
    else process.env.BOOTSTRAP_ADMIN_EMAIL = before
  })

  test('the owner’s first sign-in on a fresh deploy makes them an active admin', async () => {
    const payload = await getPayload({ config })
    const result = await signInWithGoogle(payload, { email: 'E2E-Owner@family.example', sub: 'google-owner' })
    expect(await account(payload, OWNER)).toMatchObject({ role: 'admin', status: 'active', sub: 'google-owner' })
    expect(result.location).toBe('/')
    expect(result.cookie).toContain('payload-token=')
  })

  test('an owner left as a pending member by an earlier sign-in is promoted at the next one', async () => {
    const payload = await getPayload({ config })
    // They signed in before BOOTSTRAP_ADMIN_EMAIL was set: created by Google sign-in, pending, a member.
    delete process.env.BOOTSTRAP_ADMIN_EMAIL
    await signInWithGoogle(payload, { email: OWNER, sub: 'google-owner' })
    expect(await account(payload, OWNER)).toMatchObject({ role: 'member', status: 'pending' })
    process.env.BOOTSTRAP_ADMIN_EMAIL = OWNER

    const result = await signInWithGoogle(payload, { email: OWNER, sub: 'google-owner' })
    expect(await account(payload, OWNER)).toMatchObject({ role: 'admin', status: 'active' })
    expect(result.location).toBe('/')
    expect(result.cookie).toContain('payload-token=')
  })

  test('a pending owner account is promoted with nothing left of whoever held it before', async () => {
    const payload = await getPayload({ config })
    // An account for the owner's email that the owner didn't make: older code let anyone
    // who found an empty site create one, with a password of their choosing.
    const planted = await leftBehind(payload, { email: OWNER, password: 'planted-by-a-stranger', status: 'pending' })
    await plantSessionAndResetToken(payload, planted.id)
    expect(await passwordOpens(payload, OWNER, 'planted-by-a-stranger')).toBe('pending')

    const result = await signInWithGoogle(payload, { email: OWNER, sub: 'google-owner' })
    expect(result.cookie).toContain('payload-token=')
    const owner = (await account(payload, OWNER))!
    expect(owner).toMatchObject({ id: planted.id, role: 'admin', status: 'active', sub: 'google-owner' })
    // Only the session this sign-in made; the reset token is gone; the password opens nothing.
    expect(owner.sessions).toHaveLength(1)
    expect(owner.sessions![0].id).not.toBe('planted-session')
    expect(owner.resetPasswordToken ?? null).toBeNull()
    expect(await passwordOpens(payload, OWNER, 'planted-by-a-stranger')).toBe('refused')
  })

  test('the first Google sign-in for any account that already existed drops its old password and sessions, later ones don’t', async () => {
    const payload = await getPayload({ config })
    const admin = (await account(payload, ADMIN.email)) as User
    // A relative's email, registered by someone else before the relative ever signed in.
    const planted = await leftBehind(payload, { email: STRANGER, password: 'planted-by-a-stranger', status: 'pending' })
    await plantSessionAndResetToken(payload, planted.id)

    // The relative signs in with Google: still waiting for an admin, but the account is theirs now.
    const first = await signInWithGoogle(payload, { email: STRANGER, sub: 'google-relative' })
    expect(first.location).toBe('/login?error=pending')
    const waiting = (await account(payload, STRANGER))!
    expect(waiting).toMatchObject({ id: planted.id, role: 'member', status: 'pending', sub: 'google-relative' })
    expect(waiting.sessions ?? []).toEqual([])
    expect(waiting.resetPasswordToken ?? null).toBeNull()
    expect(await passwordOpens(payload, STRANGER, 'planted-by-a-stranger')).toBe('refused')

    // Approved by an admin: the stranger's password still opens nothing.
    await payload.update({ collection: 'users', id: planted.id, data: { status: 'active' }, user: admin })
    expect(await passwordOpens(payload, STRANGER, 'planted-by-a-stranger')).toBe('refused')

    // The same Google account signing in again keeps its sessions, and a password set since.
    expect((await signInWithGoogle(payload, { email: STRANGER, sub: 'google-relative' })).cookie).toContain('payload-token=')
    await payload.update({ collection: 'users', id: planted.id, data: { password: 'set-by-the-relative' } })
    expect((await signInWithGoogle(payload, { email: STRANGER, sub: 'google-relative' })).cookie).toContain('payload-token=')
    expect((await account(payload, STRANGER))!.sessions!.length).toBeGreaterThanOrEqual(1)
    expect(await passwordOpens(payload, STRANGER, 'set-by-the-relative')).toBe('in')

    // An invitation's password (typed by the admin) goes the same way at the invited person's first sign-in.
    await payload.create({ collection: 'users', data: { email: INVITED, password: 'typed-by-the-admin', role: 'member' }, user: admin })
    expect(await passwordOpens(payload, INVITED, 'typed-by-the-admin')).toBe('in')
    expect((await signInWithGoogle(payload, { email: INVITED, sub: 'google-invited' })).cookie).toContain('payload-token=')
    expect(await passwordOpens(payload, INVITED, 'typed-by-the-admin')).toBe('refused')
    expect((await account(payload, INVITED))!.sessions).toHaveLength(1)
  })

  test('anyone else who signs in uninvited is a pending access request', async () => {
    const payload = await getPayload({ config })
    const result = await signInWithGoogle(payload, { email: STRANGER, sub: 'google-stranger' })
    expect(await account(payload, STRANGER)).toMatchObject({ role: 'member', status: 'pending', sub: 'google-stranger' })
    expect(result.location).toBe('/login?error=pending')
    expect(result.cookie).toBeNull()
  })

  test('a sign-in finished in a browser where an admin is signed in is still only an access request', async () => {
    const payload = await getPayload({ config })
    const admin = (await account(payload, ADMIN.email)) as User
    expect(admin.role).toBe('admin')
    const result = await signInWithGoogle(payload, { email: STRANGER, sub: 'google-stranger' }, admin)
    // Not an invitation: the admin didn't add this person, Google did.
    expect(await account(payload, STRANGER)).toMatchObject({ role: 'member', status: 'pending' })
    expect(result.location).toBe('/login?error=pending')
    expect(result.cookie).toBeNull()
  })

  test('an invited relative signs in and stays an active member', async () => {
    const payload = await getPayload({ config })
    const admin = (await account(payload, ADMIN.email)) as User
    // An admin adding the email in the admin panel is the invitation.
    await payload.create({ collection: 'users', data: { email: INVITED, password: crypto.randomUUID(), role: 'member' }, user: admin })
    expect(await account(payload, INVITED)).toMatchObject({ role: 'member', status: 'active' })

    const result = await signInWithGoogle(payload, { email: INVITED, sub: 'google-invited', name: 'Invited Relative' })
    // Their name comes from Google (the account itself can't set it through the API).
    expect(await account(payload, INVITED)).toMatchObject({ role: 'member', status: 'active', sub: 'google-invited', name: 'Invited Relative' })
    expect(result.location).toBe('/')
    expect(result.cookie).toContain('payload-token=')
  })

  test('a pending member who isn’t the owner is never promoted by signing in again', async () => {
    const payload = await getPayload({ config })
    await signInWithGoogle(payload, { email: STRANGER, sub: 'google-stranger' })
    const again = await signInWithGoogle(payload, { email: STRANGER, sub: 'google-stranger' })
    expect(await account(payload, STRANGER)).toMatchObject({ role: 'member', status: 'pending' })
    expect(again.location).toBe('/login?error=pending')
  })

  test('a password sign-up leaves no account at all, for the owner’s email or anyone’s', async () => {
    const payload = await getPayload({ config })
    // What Payload's first-register endpoint does on an empty site: a create with nobody signed in.
    for (const email of [OWNER, STRANGER]) {
      await expect(
        payload.create({
          collection: 'users',
          data: { email, password: 'chosen-by-whoever-found-the-site', role: 'admin', status: 'active', sub: 'made-up' } as never,
        }),
      ).rejects.toThrow(/Google|invit/i)
      expect(await account(payload, email)).toBeUndefined()
    }

    // Over HTTP too: the site has accounts, so creating one needs an admin; nothing is made.
    const response = await fetch(`${BASE}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: BASE },
      body: JSON.stringify({ email: STRANGER, password: 'x', role: 'admin', status: 'active', sub: 'made-up', context: { googleVerifiedEmail: STRANGER } }),
    })
    expect(response.status).toBe(403)
    expect(await account(payload, STRANGER)).toBeUndefined()
    // And first-register itself is closed once the site has an account.
    const firstRegister = await fetch(`${BASE}/api/users/first-register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: BASE },
      body: JSON.stringify({ email: STRANGER, password: 'chosen-by-whoever-found-the-site' }),
    })
    expect(firstRegister.status).toBe(403)
    expect(await account(payload, STRANGER)).toBeUndefined()
  })

  test('on an empty site, first-register can’t plant a password on the account the owner will get', async () => {
    test.setTimeout(180_000)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-wiki-first-register-'))
    try {
      // A fresh, empty database in its own folder, as a new deploy has before the owner's first sign-in.
      const env = { ...process.env, LOCAL_STATE_PATH: path.join(dir, 'state'), BOOTSTRAP_ADMIN_EMAIL: OWNER }
      const run = (args: string[]) => execFileSync('pnpm', args, { cwd: root, env, stdio: 'pipe' }).toString()
      run(['payload', 'migrate'])
      const printed = run(['payload', 'run', 'tests/helpers/firstRegister.ts', OWNER, 'chosen-by-whoever-found-the-site'])
      const result = JSON.parse(printed.split('RESULT ')[1].split('\n')[0]) as {
        registerError: string | null
        afterRegister: { role: string; status: string; sessions: number } | null
        signIn: { location: string; cookie: boolean }
        afterSignIn: { role: string; status: string; sessions: number } | null
        strangersPassword: 'in' | 'pending' | 'refused'
      }
      // The stranger's request is refused and leaves nothing behind…
      expect(result.registerError).toMatch(/Google|invit/i)
      expect(result.afterRegister).toBeNull()
      // …so the owner's first sign-in makes the account, and the stranger's password opens nothing.
      expect(result.signIn).toEqual({ location: '/', cookie: true })
      expect(result.afterSignIn).toEqual({ role: 'admin', status: 'active', sessions: 1 })
      expect(result.strangersPassword).toBe('refused')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('Google must say the email is verified', async () => {
    const payload = await getPayload({ config })
    const result = await signInWithGoogle(payload, { email: OWNER, sub: 'google-owner', email_verified: false })
    expect(await account(payload, OWNER)).toBeUndefined()
    expect(result.location).toBe('/login?error=failed')
  })
})
