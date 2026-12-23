import { generatePayloadCookie } from 'payload'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { secureCookies } from '@/auth/cookies'
import { passwordLoginAllowed } from '@/auth/passwordLogin'
import { readCookie, safeReturnTo } from '@/auth/returnTo'

describe('safeReturnTo', () => {
  it('keeps same-site paths', () => {
    expect(safeReturnTo('/p/shankar-ab12?lang=ta')).toBe('/p/shankar-ab12?lang=ta')
    expect(safeReturnTo('/')).toBe('/')
  })

  it('rejects anything that could leave the site', () => {
    expect(safeReturnTo('https://evil.example')).toBe('/')
    expect(safeReturnTo('//evil.example')).toBe('/')
    expect(safeReturnTo('/\\evil.example')).toBe('/')
    expect(safeReturnTo('javascript:alert(1)')).toBe('/')
  })

  it('rejects characters browsers strip before resolving the URL', () => {
    expect(safeReturnTo('/\t/evil.example')).toBe('/')
    expect(safeReturnTo('/\n/evil.example')).toBe('/')
    expect(safeReturnTo('/\r\n/evil.example')).toBe('/')
    expect(safeReturnTo('/\\\\evil.example')).toBe('/')
    expect(new URL(safeReturnTo('/%09/evil.example'), 'https://family.example').host).toBe('family.example')
  })

  it('rejects paths the URL parser normalises into another site', () => {
    // "/./" and "/../" are dropped by the parser, leaving "//evil.example":
    // a protocol-relative URL once it's in a Location header.
    for (const value of [
      '/.//evil.example',
      '/..//evil.example',
      '/a/..//evil.example',
      '/%2e//evil.example',
      '/./\\evil.example',
      '/x/../..//evil.example?next=1',
    ]) {
      expect(safeReturnTo(value), value).toBe('/')
    }
    // Doubled slashes further in are harmless.
    expect(safeReturnTo('/p//x')).toBe('/p//x')
  })

  it('never loops back into sign-in', () => {
    expect(safeReturnTo('/login?error=failed')).toBe('/')
    expect(safeReturnTo('/auth/google')).toBe('/')
    expect(safeReturnTo('/api/users/oauth/google')).toBe('/')
  })

  it('defaults to home', () => {
    expect(safeReturnTo(undefined)).toBe('/')
    expect(safeReturnTo('')).toBe('/')
  })
})

describe('readCookie', () => {
  it('finds and decodes a cookie', () => {
    expect(readCookie('a=1; fw_return_to=%2Fp%2Fx; b=2', 'fw_return_to')).toBe('/p/x')
    expect(readCookie('a=1', 'fw_return_to')).toBeUndefined()
    expect(readCookie(null, 'fw_return_to')).toBeUndefined()
  })
})

describe('passwordLoginAllowed', () => {
  it('allows passwords in dev and tests, not in production unless asked', () => {
    expect(passwordLoginAllowed({ NODE_ENV: 'development' })).toBe(true)
    expect(passwordLoginAllowed({ NODE_ENV: 'test' })).toBe(true)
    expect(passwordLoginAllowed({ NODE_ENV: 'production' })).toBe(false)
    expect(passwordLoginAllowed({ NODE_ENV: 'production', ALLOW_PASSWORD_LOGIN: 'true' })).toBe(true)
  })
})

// The Google plugin doesn't load outside Next; nothing about cookies comes from it.
vi.mock('@/auth/google', () => ({ ACCESS_PENDING: 'ACCESS_PENDING', googleVerifiedEmail: (): undefined => undefined }))

describe('the session cookie', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  /** The Set-Cookie Payload writes at sign-in for the Users collection as configured under `env`. */
  async function sessionCookie(env: Record<string, string | undefined>) {
    vi.resetModules()
    for (const [name, value] of Object.entries({ SERVER_URL: undefined, ...env })) vi.stubEnv(name, value)
    const { Users } = await import('@/collections/Users')
    const auth = typeof Users.auth === 'object' ? Users.auth : {}
    return generatePayloadCookie({
      // Payload's own defaults (addDefaultsToAuthConfig) under what the collection sets.
      collectionAuthConfig: { tokenExpiration: 7200, ...auth, cookies: { sameSite: 'Lax', secure: false, ...auth.cookies } } as never,
      cookiePrefix: 'payload',
      token: 'token',
    })
  }

  it('is only ever sent over https on the live site', async () => {
    for (const env of [
      { NODE_ENV: 'production', SERVER_URL: 'https://wiki.example' },
      // Fails safe: a deploy that forgot SERVER_URL, or mistyped it.
      { NODE_ENV: 'production' },
      { NODE_ENV: 'production', SERVER_URL: 'http://wiki.example' },
      { NODE_ENV: 'production', SERVER_URL: 'http://localhost.evil.example' },
      // A dev server behind an https address (a tunnel).
      { NODE_ENV: 'development', SERVER_URL: 'https://dev.wiki.example' },
    ]) {
      const cookie = await sessionCookie(env)
      expect(cookie, JSON.stringify(env)).toMatch(/^payload-token=token; /)
      expect(cookie, JSON.stringify(env)).toMatch(/; Secure/)
      expect(cookie, JSON.stringify(env)).toMatch(/; HttpOnly/)
      expect(cookie, JSON.stringify(env)).toMatch(/; SameSite=Lax/)
    }
  })

  it('decides from where the site says it is served', () => {
    expect(secureCookies({ NODE_ENV: 'production', SERVER_URL: 'https://wiki.example/' })).toBe(true)
    expect(secureCookies({ NODE_ENV: 'production', SERVER_URL: ' HTTPS://Wiki.Example ' })).toBe(true)
    expect(secureCookies({ NODE_ENV: 'production' })).toBe(true)
    expect(secureCookies({ NODE_ENV: 'production', SERVER_URL: '' })).toBe(true)
    expect(secureCookies({ NODE_ENV: 'production', SERVER_URL: 'http://localhost@evil.example' })).toBe(true)
    expect(secureCookies({ NODE_ENV: 'production', SERVER_URL: 'http://localhost' })).toBe(false)
    expect(secureCookies({ NODE_ENV: 'production', SERVER_URL: 'http://[::1]:8787' })).toBe(false)
    expect(secureCookies({ NODE_ENV: 'development', SERVER_URL: 'http://wiki.test:3000' })).toBe(false)
    expect(secureCookies({})).toBe(false)
  })

  it('still works over plain http on this machine: development, tests, a production build tried locally', async () => {
    for (const env of [
      { NODE_ENV: 'development' },
      { NODE_ENV: 'development', SERVER_URL: 'http://localhost:3480' },
      { NODE_ENV: 'test' },
      { NODE_ENV: 'production', SERVER_URL: 'http://localhost:8787' },
      { NODE_ENV: 'production', SERVER_URL: 'http://127.0.0.1:8787/' },
    ]) {
      const cookie = await sessionCookie(env)
      expect(cookie, JSON.stringify(env)).not.toMatch(/Secure/)
      expect(cookie, JSON.stringify(env)).toMatch(/; HttpOnly/)
      expect(cookie, JSON.stringify(env)).toMatch(/; SameSite=Lax/)
    }
  })
})
