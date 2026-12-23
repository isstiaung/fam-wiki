import { defineMachine, isStale } from '@/lib/stateMachine'
import type { Import } from '@/payload-types'

/**
 * An import's life (the `status` of `imports`, src/collections/Imports.ts):
 *
 *   applying ──finish──▶ done ──undo──▶ undoing ──(record deleted)──▶ gone
 *     │  ▲ step (each batch, sent by the admin's browser)       ▲  │ undoStep (a batch at a time)
 *     │  │                                                        │  └─ stopped part-way: Undo again finishes it
 *     └──┴─ quiet for IMPORT_QUIET_MS: "stopped" (the tab closed) ─┘ undo
 *
 * `stopped` is never written: it's an `applying` import that has gone quiet
 * (importState). Undo may start from `done`, or from `applying` only once it
 * has stopped (the claim checks it's been quiet for IMPORT_QUIET_MS), never
 * from an import still running in another tab. Starting the undo is a claim (src/lib/stateMachine.ts),
 * so two tabs can't both start it; an `undoing` import is finished by
 * calling undo again.
 */
export const IMPORT = defineMachine({
  name: 'import',
  states: ['applying', 'stopped', 'done', 'undoing'],
  events: {
    step: { from: ['applying'], to: 'applying', by: ['admin'] },
    finish: { from: ['applying'], to: 'done', by: ['admin'] },
    // From `applying` only when stopped: see above.
    undo: { from: ['done', 'applying'], to: 'undoing', by: ['admin'] },
    // The import's own run gives up after a failed batch and takes back what it wrote.
    abandon: { from: ['applying'], to: 'undoing', by: ['admin'] },
    undoStep: { from: ['undoing'], to: 'undoing', by: ['admin'] },
  },
})
export type ImportState = (typeof IMPORT.states)[number]

/** An import's browser sends a batch every few seconds; this long without one, it has stopped. */
export const IMPORT_QUIET_MS = 5 * 60_000

/** Where an import stands, `stopped` included. */
export function importState(record: Pick<Import, 'status' | 'updatedAt'>, now = Date.now()): ImportState {
  if (record.status === 'applying') return isStale(record.updatedAt, IMPORT_QUIET_MS, now) ? 'stopped' : 'applying'
  return record.status
}
