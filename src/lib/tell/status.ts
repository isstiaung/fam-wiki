import { createHash } from 'node:crypto'

import type { Payload } from 'payload'

import { canTransition, claim, defineMachine, isStale } from '@/lib/stateMachine'
import type { TellSubmission } from '@/payload-types'

/**
 * A Tell the wiki submission's life (the `status` of `tell-submissions`):
 *
 *   reading ──proposed──▶ ready ──apply──▶ applying ──applied──▶ applied ──undo──▶ undoing ──undone──▶ undone
 *      │                  ▲  │               │  │                  ▲                │
 *      └──readFailed──▶ failed  └─readAgain    │  └─applyFailed─▶ ready  └──undoRefused──┘
 *            ▲   readAgain (from failed, ready,  └─recover (stuck: put back what it wrote) ─▶ ready
 *            └── or a reading that has gone quiet) ─▶ reading
 *
 * Every move is a `claim` (src/lib/stateMachine.ts): one conditional
 * UPDATE, so of two tabs or two clicks exactly one goes ahead. A request
 * that was killed (a closed tab, a Worker cut off) leaves `reading`,
 * `applying` or `undoing` behind; once it has been quiet for the state's
 * QUIET time, or a failure was recorded in `error`, the page offers the way
 * on (read again, put back what an apply wrote, finish undoing). See
 * tellView for what the page shows in each state.
 */
export const TELL = defineMachine({
  name: 'tell',
  states: ['reading', 'ready', 'failed', 'applying', 'applied', 'undoing', 'undone'],
  events: {
    proposed: { from: ['reading'], to: 'ready', by: ['system'] },
    readFailed: { from: ['reading'], to: 'failed', by: ['system'] },
    // From `reading` only once it has gone quiet: never while Claude is still reading it.
    readAgain: { from: ['failed', 'ready', 'reading'], to: 'reading', by: ['admin'] },
    apply: { from: ['ready'], to: 'applying', by: ['admin'] },
    applied: { from: ['applying'], to: 'applied', by: ['system'] },
    // The apply failed and took back what it wrote.
    applyFailed: { from: ['applying'], to: 'ready', by: ['system'] },
    // A stuck apply (killed, or its own rollback failed): what it wrote has been put back.
    recover: { from: ['applying'], to: 'ready', by: ['admin'] },
    // From `undoing` only when stuck: finishing an undo that stopped part-way.
    undo: { from: ['applied', 'undoing'], to: 'undoing', by: ['admin'] },
    undone: { from: ['undoing'], to: 'undone', by: ['system'] },
    // Refused before changing anything (something added since refers to its people).
    undoRefused: { from: ['undoing'], to: 'applied', by: ['system'] },
  },
})
export type TellStatus = (typeof TELL.states)[number]
type TellEvent = keyof typeof TELL.events

/** How long each in-between state may go without a word before it counts as stopped. */
export const QUIET_MS: Partial<Record<TellStatus, number>> = {
  // A long document at high effort takes minutes.
  reading: 15 * 60_000,
  // At most 60 records: seconds.
  applying: 2 * 60_000,
  undoing: 2 * 60_000,
}

type Row = Pick<TellSubmission, 'id' | 'status' | 'updatedAt' | 'error'>

/** An in-between state whose request has died, or recorded that it failed: the admin can take it over. */
export const isStuck = (s: Row, now = Date.now()) => {
  const quiet = QUIET_MS[s.status]
  return quiet !== undefined && (Boolean(s.error) || isStale(s.updatedAt, quiet, now))
}

/** What the submission page offers in each state. */
export type TellAction = 'readAgain' | 'review' | 'recover' | 'undo' | 'finishUndo'

export interface TellView {
  status: TellStatus
  /** A request is working on it right now (reading, applying or undoing): wait, then reload. */
  busy: boolean
  /** It stopped part-way: say so, and offer `actions`. */
  stuck: boolean
  actions: TellAction[]
}

/** Where a submission stands for the page: busy, stuck, and what the admin can do next. */
export function tellView(s: Row, now = Date.now()): TellView {
  const stuck = isStuck(s, now)
  const busy = QUIET_MS[s.status] !== undefined && !stuck
  const actions: TellAction[] = []
  if (s.status === 'failed' || s.status === 'ready' || (s.status === 'reading' && stuck)) actions.push('readAgain')
  if (s.status === 'ready') actions.push('review')
  if (s.status === 'applying' && stuck) actions.push('recover')
  if (s.status === 'applied') actions.push('undo')
  if (s.status === 'undoing' && stuck) actions.push('finishUndo')
  return { status: s.status, busy, stuck, actions }
}

/**
 * Move a submission on by `event`. For the events that take over an
 * in-between state (read again from `reading`, recover, finish undoing),
 * pass the row as read: the claim then goes ahead only if it was stuck and
 * nothing has touched it since, so two tabs can't both take it over.
 */
export async function moveTell(payload: Payload, event: TellEvent, s: Row, set: Record<string, string | number | null> = {}) {
  if (!canTransition(TELL, event, s.status)) return false
  const takingOver = event === 'recover' || TELL.events[event].to === s.status
  if (takingOver && !isStuck(s)) return false
  return claim(payload, TELL, event, {
    collection: 'tell-submissions',
    id: s.id,
    from: [s.status],
    ...(takingOver ? { unchangedSince: s.updatedAt } : {}),
    set,
  })
}

/** A short fingerprint of a proposal: the review form sends it back, so an apply uses the proposal the admin ticked. */
export const proposalStamp = (proposal: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(proposal ?? null))
    .digest('base64url')
    .slice(0, 16)
