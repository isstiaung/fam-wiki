import { sql } from '@payloadcms/db-d1-sqlite/drizzle'
import type { CollectionSlug, Payload } from 'payload'

/**
 * The wiki's long-running jobs (a restore, a Tell the wiki submission, an
 * import, a merge…) each move through a few states. Each one declares them
 * here, in one place, with `defineMachine`: its states, the events that move
 * it on, which states each event may start from, and who may trigger it.
 * Code never writes a state directly: it asks for an event, and
 * `nextState` / `claim` refuse anything the declaration doesn't allow.
 *
 * `claim` is how a request takes a job for itself: a compare-and-set
 * (`UPDATE … SET status = to WHERE id = ? AND status IN (from…)`), one SQL
 * statement, so of two tabs or two clicks exactly one wins and the other is
 * told so. Payload's own `update({ where })` reads first and writes after,
 * which leaves a gap for a second request.
 *
 * Declarations: src/lib/backup/restore.ts (RESTORE), src/lib/tell/status.ts
 * (TELL), src/collections/Imports.ts → src/lib/import/status.ts (IMPORT),
 * src/lib/merge/apply.ts (MERGE), src/lib/moderation.ts (REVIEW) and
 * src/lib/accounts.ts (ACCOUNT, CLAIM).
 */

/** Who may trigger an event. `system` is the app itself (a step finishing, a read failing). */
export type Actor = 'admin' | 'member' | 'system'

export interface Transition<S extends string> {
  from: readonly S[]
  to: S
  by: readonly Actor[]
}

export interface Machine<S extends string, E extends string> {
  /** For messages and logs. */
  name: string
  states: readonly S[]
  events: { readonly [K in E]: Transition<S> }
}

/** Declare a machine. Checks at load time that every transition names a declared state. */
export function defineMachine<const S extends string, const E extends string>(machine: Machine<S, E>): Machine<S, E> {
  for (const [event, t] of Object.entries(machine.events) as [E, Transition<S>][]) {
    for (const s of [...t.from, t.to]) {
      if (!machine.states.includes(s)) throw new Error(`${machine.name}: ${event} names unknown state ${s}`)
    }
  }
  return machine
}

/** An event asked for from a state it can't start from. */
export class InvalidTransition extends Error {
  constructor(
    readonly machine: string,
    readonly event: string,
    readonly from: string | null | undefined,
  ) {
    super(`${machine}: can't ${event} from ${from ?? 'nothing'}`)
  }
}

/** Whether `event` may happen from state `from` (and, if `by` is given, be triggered by them). */
export function canTransition<S extends string, E extends string>(
  machine: Machine<S, E>,
  event: E,
  from: S | null | undefined,
  by?: Actor,
): boolean {
  const t = machine.events[event]
  return from != null && t.from.includes(from) && (by === undefined || t.by.includes(by))
}

/** The state `event` leads to from `from`; throws InvalidTransition if it isn't allowed. */
export function nextState<S extends string, E extends string>(
  machine: Machine<S, E>,
  event: E,
  from: S | null | undefined,
  by?: Actor,
): S {
  if (!canTransition(machine, event, from, by)) throw new InvalidTransition(machine.name, event, from)
  return machine.events[event].to
}

/** The events that may happen from `from`, e.g. to decide which buttons a page shows. */
export function eventsFrom<S extends string, E extends string>(machine: Machine<S, E>, from: S | null | undefined, by?: Actor): E[] {
  return (Object.keys(machine.events) as E[]).filter((e) => canTransition(machine, e, from, by))
}

/** Whether a job last touched at `updatedAt` has gone quiet for longer than `ms` (its request was killed). */
export const isStale = (updatedAt: string | null | undefined, ms: number, now = Date.now()) =>
  !updatedAt || now - new Date(updatedAt).getTime() > ms

type Column = string | number | null

export interface ClaimOptions<S extends string> {
  collection: CollectionSlug
  id: number | string
  /** The state column; `status` unless said otherwise. */
  field?: string
  /** Narrow the event's `from` states, e.g. only `reading` that has gone stale. */
  from?: readonly S[]
  /** Only if the row's `updated_at` is older than this (ISO time): for taking over a job whose request died. */
  staleBefore?: string
  /** Only if the row's `updated_at` is exactly this: nothing else changed it since the person looked. */
  unchangedSince?: string
  /** Other plain columns to set in the same statement (snake_case is worked out from the field name). */
  set?: Record<string, Column>
}

const column = (field: string) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)

/**
 * Move one record on by `event` if, and only if, it is still in one of the
 * event's `from` states: a single conditional UPDATE, so two requests can't
 * both win. Returns false (changing nothing) when the record has moved on or
 * doesn't exist. Bypasses Payload's hooks: only for plain status columns,
 * and `updated_at` is set so the record shows when it last moved.
 */
export async function claim<S extends string, E extends string>(
  payload: Payload,
  machine: Machine<S, E>,
  event: E,
  { collection, id, field = 'status', from, staleBefore, unchangedSince, set = {} }: ClaimOptions<S>,
): Promise<boolean> {
  const t = machine.events[event]
  const allowed = (from ?? t.from).filter((s) => t.from.includes(s))
  if (!allowed.length) throw new InvalidTransition(machine.name, event, from?.join('|'))
  const now = new Date().toISOString()
  const table = sql.identifier(tableName(payload, collection))
  const assignments = [
    sql`${sql.identifier(column(field))} = ${t.to}`,
    sql`${sql.identifier('updated_at')} = ${now}`,
    ...Object.entries(set).map(([f, v]) => sql`${sql.identifier(column(f))} = ${v}`),
  ]
  const conditions = [
    sql`${sql.identifier('id')} = ${id}`,
    sql`${sql.identifier(column(field))} in (${sql.join(
      allowed.map((s) => sql`${s}`),
      sql`, `,
    )})`,
    ...(staleBefore ? [sql`${sql.identifier('updated_at')} < ${staleBefore}`] : []),
    ...(unchangedSince ? [sql`${sql.identifier('updated_at')} = ${unchangedSince}`] : []),
  ]
  const rows = await drizzle(payload).all(
    sql`update ${table} set ${sql.join(assignments, sql`, `)} where ${sql.join(conditions, sql` and `)} returning ${sql.identifier('id')}`,
  )
  return rows.length > 0
}

/**
 * The same compare-and-set for a JSON record in Payload's key-value store
 * (`payload-kv`, e.g. a merge record): moves `$.status` on, and merges
 * `patch` into the JSON, only if the status is still one of `from`.
 */
export async function claimKv<S extends string, E extends string>(
  payload: Payload,
  machine: Machine<S, E>,
  event: E,
  key: string,
  {
    from,
    patch = {},
    match = {},
  }: {
    from?: readonly S[]
    patch?: Record<string, unknown>
    /** Other JSON paths that must still hold these values (`$.undoing.at`…): nothing changed them since. */
    match?: Record<string, string | null>
  } = {},
): Promise<boolean> {
  const t = machine.events[event]
  const allowed = (from ?? t.from).filter((s) => t.from.includes(s))
  if (!allowed.length) throw new InvalidTransition(machine.name, event, from?.join('|'))
  const merged = JSON.stringify({ ...patch, status: t.to })
  const rows = await drizzle(payload).all(
    sql`update ${sql.identifier('payload_kv')} set ${sql.identifier('data')} = json_patch(${sql.identifier('data')}, ${merged})
      where ${sql.identifier('key')} = ${key} and json_extract(${sql.identifier('data')}, '$.status') in (${sql.join(
        allowed.map((s) => sql`${s}`),
        sql`, `,
      )})${sql.join(
        Object.entries(match).map(([path, value]) =>
          value === null
            ? sql` and json_extract(${sql.identifier('data')}, ${path}) is null`
            : sql` and json_extract(${sql.identifier('data')}, ${path}) = ${value}`,
        ),
        sql``,
      )} returning ${sql.identifier('id')}`,
  )
  return rows.length > 0
}

interface DrizzleLike {
  all: (query: ReturnType<typeof sql>) => Promise<unknown[]>
}

const drizzle = (payload: Payload) => (payload.db as unknown as { drizzle: DrizzleLike }).drizzle

function tableName(payload: Payload, collection: CollectionSlug) {
  const map = (payload.db as unknown as { tableNameMap: Map<string, string> }).tableNameMap
  const snake = column(collection).replace(/-/g, '_')
  return map.get(snake) ?? snake
}
