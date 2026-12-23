import { expect, test } from '@playwright/test'
import { createLocalReq, getPayload, type Config, type Endpoint, type Payload, type PayloadRequest } from 'payload'
import { OAuth2Plugin } from 'payload-oauth2'

import { googleOptions } from '../../src/auth/google.js'
import config from '../../src/payload.config.js'
import type { User } from '../../src/payload-types.js'
import { ADMIN, BASE } from '../helpers/session'

// Needs the dev seed (`pnpm seed`). No browser and no Google: the plugin's
// real callback endpoint runs in this process against the dev database, with
// only the two requests to Google (the code exchange and userinfo) stubbed.
// Everything after them is the real thing: our getUserInfo, the plugin's
// find/create/update, the Users hooks, beforeLogin and the session cookie.

const OWNER = 'e2e-owner@family.example'
const STRANGER = 'e2e-stranger@family.example'
const INVITED = 'e2e-invited@family.example'
const EMAILS = [OWNER, STRANGER, INVITED]

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'

/** The callback handler exactly as the plugin registers it on the users collection. */
function callbackHandler() {
  const plugin = OAuth2Plugin({ ...googleOptions(BASE), enabled: true, clientId: 'e2e-client', clientSecret: 'e2e-secret' })
  const built = plugin({ collections: [{ slug: 'users', auth: true, fields: [] }] } as unknown as Config) as Config
  const endpoints = (built.collections![0].endpoints || []) as Endpoint[]
  const callback = endpoints.find((e) => e.path === '/oauth/google/callback' && e.method === 'get')
  if (!callback) throw new Error('The OAuth plugin registered no callback endpoint')
  return callback.handler
}

/**
 * Finish a Google sign-in as `google` would have it, in a browser where
 * `signedInAs` (if anyone) already has a session. Returns where the callback
 * redirects and whether it set a session cookie.
 */
async function signInWithGoogle(
  payload: Payload,
  google: { email: string; sub: string; name?: string; email_verified?: boolean },
  signedInAs?: User,
) {
  const realFetch = globalThis.fetch
  const calls: string[] = []
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push(url)
    if (url === TOKEN_URL) {
      // PKCE: the verifier from the browser's cookie goes with the code.
      expect(String(init?.body)).toContain('code=e2e-code')
      expect(String(init?.body)).toContain('code_verifier=e2e-verifier')
      return Response.json({ access_token: 'e2e-access-token' })
    }
    if (url === USERINFO_URL) {
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer e2e-access-token')
      return Response.json({ email_verified: true, name: 'E2E Google', ...google })
    }
    throw new Error(`Unexpected request to ${url}: this test must not reach outside services`)
  }) as typeof fetch
  try {
    const req = (await createLocalReq({ user: signedInAs }, payload)) as PayloadRequest
    Object.assign(req, {
      method: 'GET',
      query: { code: 'e2e-code' },
      headers: new Headers({ cookie: 'pkce_verifier=e2e-verifier' }),
    })
    const response = (await callbackHandler()(req)) as Response
    expect(response.status).toBe(302)
    expect(calls).toEqual([TOKEN_URL, USERINFO_URL])
    return { location: response.headers.get('Location'), cookie: response.headers.get('Set-Cookie') }
  } finally {
    globalThis.fetch = realFetch
  }
}

const account = async (payload: Payload, email: string) =>
  (await payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 1, depth: 0, showHiddenFields: true })).docs[0] as
    | (User & { sub?: string | null })
    | undefined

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
    // What the bug left behind: created by Google sign-in, pending, a member.
    await payload.create({ collection: 'users', data: { email: OWNER, password: crypto.randomUUID(), sub: 'google-owner' } as never })
    expect(await account(payload, OWNER)).toMatchObject({ role: 'member', status: 'pending' })

    const result = await signInWithGoogle(payload, { email: OWNER, sub: 'google-owner' })
    expect(await account(payload, OWNER)).toMatchObject({ role: 'admin', status: 'active' })
    expect(result.location).toBe('/')
    expect(result.cookie).toContain('payload-token=')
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

    const result = await signInWithGoogle(payload, { email: INVITED, sub: 'google-invited' })
    expect(await account(payload, INVITED)).toMatchObject({ role: 'member', status: 'active', sub: 'google-invited' })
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

  test('a password sign-up can’t claim the owner’s email, even with a Google id or a forged context', async () => {
    const payload = await getPayload({ config })
    // What Payload's first-register endpoint does on an empty site: a create with nobody signed in.
    await payload.create({
      collection: 'users',
      data: { email: OWNER, password: 'chosen-by-whoever-found-the-site', role: 'admin', status: 'active', sub: 'made-up' } as never,
    })
    expect(await account(payload, OWNER)).toMatchObject({ role: 'member', status: 'pending' })

    // Over HTTP too: the site has accounts, so creating one needs an admin; nothing is made.
    const response = await fetch(`${BASE}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: BASE },
      body: JSON.stringify({ email: STRANGER, password: 'x', role: 'admin', status: 'active', sub: 'made-up', context: { googleVerifiedEmail: STRANGER } }),
    })
    expect(response.status).toBe(403)
    expect(await account(payload, STRANGER)).toBeUndefined()
  })

  test('Google must say the email is verified', async () => {
    const payload = await getPayload({ config })
    const result = await signInWithGoogle(payload, { email: OWNER, sub: 'google-owner', email_verified: false })
    expect(await account(payload, OWNER)).toBeUndefined()
    expect(result.location).toBe('/login?error=failed')
  })
})
