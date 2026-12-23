import { describe, expect, it } from 'vitest'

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
