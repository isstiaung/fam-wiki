import { describe, expect, it } from 'vitest'

import { ACCOUNT, CLAIM } from '@/lib/accounts'
import { canTransition, defineMachine, eventsFrom, InvalidTransition, isStale, nextState } from '@/lib/stateMachine'

const DOOR = defineMachine({
  name: 'door',
  states: ['open', 'closed', 'locked'],
  events: {
    close: { from: ['open'], to: 'closed', by: ['member', 'admin'] },
    lock: { from: ['closed'], to: 'locked', by: ['admin'] },
    open: { from: ['closed'], to: 'open', by: ['member', 'admin'] },
  },
})

describe('defineMachine', () => {
  it('allows only the declared moves, by the declared people', () => {
    expect(nextState(DOOR, 'close', 'open')).toBe('closed')
    expect(canTransition(DOOR, 'lock', 'open')).toBe(false)
    expect(canTransition(DOOR, 'lock', 'closed', 'member')).toBe(false)
    expect(canTransition(DOOR, 'lock', 'closed', 'admin')).toBe(true)
    expect(canTransition(DOOR, 'open', null)).toBe(false)
    expect(() => nextState(DOOR, 'lock', 'open')).toThrow(InvalidTransition)
    expect(eventsFrom(DOOR, 'closed', 'member')).toEqual(['open'])
  })

  it('refuses a declaration that names a state it doesn’t have', () => {
    expect(() =>
      defineMachine({ name: 'typo', states: ['a', 'b'], events: { go: { from: ['a'], to: 'c' as 'b', by: ['admin'] } } }),
    ).toThrow(/unknown state c/)
  })

  it('calls a job stale once it has been quiet long enough', () => {
    const now = Date.parse('2026-06-01T12:00:00.000Z')
    expect(isStale('2026-06-01T11:59:00.000Z', 120_000, now)).toBe(false)
    expect(isStale('2026-06-01T11:57:00.000Z', 120_000, now)).toBe(true)
    expect(isStale(undefined, 120_000, now)).toBe(true)
  })
})

describe('accounts and claims', () => {
  it('lets only admins approve or remove accounts and decide claims', () => {
    expect(canTransition(ACCOUNT, 'approve', 'pending', 'member')).toBe(false)
    expect(canTransition(ACCOUNT, 'remove', 'active', 'admin')).toBe(true)
    expect(canTransition(CLAIM, 'approve', 'requested', 'admin')).toBe(true)
    expect(canTransition(CLAIM, 'approve', 'none', 'admin')).toBe(false)
  })
})
