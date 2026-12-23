import assert from 'node:assert/strict'

import { createLocalReq, type Config, type Endpoint, type Payload, type PayloadRequest } from 'payload'
import { OAuth2Plugin } from 'payload-oauth2'

import { googleOptions } from '../../src/auth/google.js'
import type { User } from '../../src/payload-types.js'
import { BASE } from './session'

// A Google sign-in without a browser and without Google: the plugin's real
// callback endpoint runs in this process against the database, with only the
// two requests to Google (the code exchange and userinfo) stubbed. Everything
// after them is the real thing: our getUserInfo, the plugin's
// find/create/update, the Users hooks, beforeLogin and the session cookie.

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
export async function signInWithGoogle(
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
      assert.match(String(init?.body), /code=e2e-code/)
      assert.match(String(init?.body), /code_verifier=e2e-verifier/)
      return Response.json({ access_token: 'e2e-access-token' })
    }
    if (url === USERINFO_URL) {
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer e2e-access-token')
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
    assert.equal(response.status, 302)
    assert.deepEqual(calls, [TOKEN_URL, USERINFO_URL])
    return { location: response.headers.get('Location'), cookie: response.headers.get('Set-Cookie') }
  } finally {
    globalThis.fetch = realFetch
  }
}

/** An account's secrets, as stored (hidden fields included). */
export type StoredAccount = User & {
  sub?: string | null
  hash?: string | null
  salt?: string | null
  resetPasswordToken?: string | null
  sessions?: { id: string }[] | null
}

export const account = async (payload: Payload, email: string) =>
  (await payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 1, depth: 0, showHiddenFields: true })).docs[0] as
    | StoredAccount
    | undefined

/**
 * What a password gets for an account: `in` (signed in), `pending` (the
 * password was right, but the account is waiting for approval) or `refused`
 * (wrong password). Password sign-in is allowed here because this isn't production.
 */
export async function passwordOpens(payload: Payload, email: string, password: string): Promise<'in' | 'pending' | 'refused'> {
  try {
    await payload.login({ collection: 'users', data: { email, password } })
    return 'in'
  } catch (error) {
    return error instanceof Error && error.message.includes('ACCESS_PENDING') ? 'pending' : 'refused'
  }
}
