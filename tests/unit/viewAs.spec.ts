import { describe, expect, it } from 'vitest'

import {
  asMember,
  parseViewAs,
  PREVIEW_USER_ID,
  viewAsValue,
  viewOnlyRedirect,
  withoutViewOnly,
} from '@/lib/viewAs'
import type { Viewer } from '@/lib/viewer'
import type { User } from '@/payload-types'

const admin: Viewer = {
  payload: {} as Viewer['payload'],
  user: { id: 1, role: 'admin', name: 'Admin', email: 'admin@family.local', person: 7, requestedPerson: null } as User,
  role: 'admin',
  personId: '7',
  language: 'en',
  kinship: {},
}

describe('the view-as cookie', () => {
  it('reads any member or one relative, and nothing else', () => {
    expect(parseViewAs('member')).toEqual({})
    expect(parseViewAs('person:42')).toEqual({ personId: '42' })
    expect(parseViewAs(undefined)).toBeUndefined()
    expect(parseViewAs('admin')).toBeUndefined()
    expect(parseViewAs('person:42; role=admin')).toBeUndefined()
  })

  it('round-trips', () => {
    expect(parseViewAs(viewAsValue({}))).toEqual({})
    expect(parseViewAs(viewAsValue({ personId: '42' }))).toEqual({ personId: '42' })
  })
})

describe('seeing the wiki as a member', () => {
  it('renders as a member from the admin’s own place in the tree, with nobody’s drafts as “yours”', () => {
    const viewer = asMember(admin, {})
    expect(viewer.role).toBe('member')
    expect(viewer.user.role).toBe('member')
    expect(viewer.user.id).toBe(PREVIEW_USER_ID)
    expect(viewer.personId).toBe('7')
    expect(viewer.viewingAs).toEqual({ personId: undefined, name: undefined })
  })

  it('takes a relative’s place in the tree for their kinship words and Help fill in', () => {
    const viewer = asMember(admin, { personId: '42' }, 'Ravi')
    expect(viewer.personId).toBe('42')
    expect(viewer.user).toMatchObject({ person: 42, name: 'Ravi', requestedPerson: null })
    expect(viewer.viewingAs).toEqual({ personId: '42', name: 'Ravi' })
  })

  it('leaves the admin’s own viewer untouched', () => {
    asMember(admin, { personId: '42' }, 'Ravi')
    expect(admin.role).toBe('admin')
    expect(admin.user).toMatchObject({ id: 1, role: 'admin', name: 'Admin' })
  })
})

describe('a write refused while viewing as a member', () => {
  it('goes back to the page it came from, flagged', () => {
    expect(viewOnlyRedirect('http://localhost:3100/add?person=3', '/add')).toBe('/add?person=3&viewOnly=1')
    expect(viewOnlyRedirect(null, '/me')).toBe('/me?viewOnly=1')
  })

  it('never leaves the site', () => {
    expect(viewOnlyRedirect('https://evil.example//evil.example/x', '/')).toBe('/?viewOnly=1')
    expect(viewOnlyRedirect('not a url', '/login')).toBe('/?viewOnly=1')
  })

  it('drops the flag on the way back to the admin view', () => {
    expect(withoutViewOnly('/add?person=3&viewOnly=1')).toBe('/add?person=3')
    expect(withoutViewOnly('https://evil.example')).toBe('/')
  })
})
