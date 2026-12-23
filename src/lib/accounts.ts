import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import type { Payload } from 'payload'

import { isActive } from '@/access'
import { defineMachine } from '@/lib/stateMachine'

/**
 * An account's access (the `status` of `users`, src/collections/Users.ts):
 *
 *   (sign-in, uninvited) ──request──▶ pending ──approve──▶ active
 *   (admin adds an email) ──invite──▶ active ──remove──▶ pending
 *
 * Setting an account back to pending is how an admin removes someone. Old
 * rows may have no status: they were made before it existed and count as
 * active. Every check goes through one function, `isActive` (src/access),
 * which is "not pending", so a missing status never locks anyone out.
 */
export const ACCOUNT = defineMachine({
  name: 'account',
  states: ['pending', 'active'],
  events: {
    approve: { from: ['pending'], to: 'active', by: ['admin'] },
    remove: { from: ['active'], to: 'pending', by: ['admin'] },
  },
})

/**
 * "This is me" (an account's `requestedPerson` → `person`):
 *
 *   none ──claim──▶ requested ──approve──▶ linked
 *                      └──reject──▶ none
 *
 * Only active accounts' claims are shown for review or can be approved, and
 * one person can be linked to one account: approve is a single conditional
 * UPDATE (linkClaimedPerson), so two approvals at once can't both link the same
 * person.
 */
export const CLAIM = defineMachine({
  name: 'claim',
  states: ['none', 'requested', 'linked'],
  events: {
    claim: { from: ['none', 'linked'], to: 'requested', by: ['member', 'admin'] },
    approve: { from: ['requested'], to: 'linked', by: ['admin'] },
    reject: { from: ['requested'], to: 'none', by: ['admin'] },
  },
})

export { isActive }

/**
 * Link an active account to the person it claimed, if, and only if, it
 * still claims that person and no other account is that person: one SQL
 * statement, so of two approvals at once (two claims to one person) only one
 * links. Returns false when it didn't.
 */
export async function linkClaimedPerson(payload: Payload, userId: number | string, personId: number | string): Promise<boolean> {
  const db = (payload.db as unknown as { drizzle: { all: (q: ReturnType<typeof sql>) => Promise<unknown[]> } }).drizzle
  const rows = await db.all(sql`
    update users set person_id = requested_person_id, requested_person_id = null, updated_at = ${new Date().toISOString()}
    where id = ${userId} and requested_person_id = ${personId} and (status is null or status != 'pending')
      and not exists (select 1 from users other where other.person_id = ${personId} and other.id != ${userId})
    returning id`)
  return rows.length > 0
}
