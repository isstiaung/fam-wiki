import fs from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

import { ACCESS_PENDING, googleOptions } from '@/auth/google'

// The plugin's own files don't load outside a bundler, and only our options are under test.
vi.mock('payload-oauth2', () => ({ OAuth2Plugin: (): undefined => undefined }))

describe('a Google sign-in that fails', () => {
  const fail = (error: unknown) => {
    const logged: string[] = []
    const req = { payload: { logger: { error: (message: string) => logged.push(message) } } }
    const { failureRedirect } = googleOptions('https://wiki.example')
    const to = (failureRedirect as (req: unknown, error: unknown) => string)(req, error)
    return { to, logged }
  }

  it('says so on the sign-in page and records why, which the page does not show', () => {
    const { to, logged } = fail(new Error('No access token: {"error":"invalid_grant"}'))
    expect(to).toBe('/login?error=failed')
    expect(logged).toEqual(['Google sign-in failed: No access token: {"error":"invalid_grant"}'])
    expect(fail('not an Error').logged).toEqual(['Google sign-in failed: not an Error'])
  })

  it('tells a waiting account it is waiting, and records nothing: that is not a failure', () => {
    const { to, logged } = fail(new Error(`${ACCESS_PENDING}: an admin hasn't approved this account yet.`))
    expect(to).toBe('/login?error=pending')
    expect(logged).toEqual([])
  })
})

describe('making an account on the live site', () => {
  // Cloudflare Workers refuse Payload's default of 600,000 iterations, and only
  // the live runtime does: a first sign-in there failed with nothing local to show it.
  it('hashes passwords with an iteration count Cloudflare Workers accept', () => {
    const config = fs.readFileSync(new URL('../../src/payload.config.ts', import.meta.url), 'utf8')
    expect(config).toMatch(/^\s*auth: \{ passwordHashIterations: 100000 \},$/m)
  })
})
