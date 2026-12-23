import type { NextRequest } from 'next/server.js'
import { getTranslations } from 'next-intl/server'
import { getPayload } from 'payload'

import { isAdmin } from '@/access'
import type { RecordItem } from '@/lib/backup/archive'
import { RESTORE_ORDER, type BackupSlug, type Doc } from '@/lib/backup/format'
import {
  beginRestore,
  clearPartialRestore,
  completeRestore,
  endRestore,
  finishRestore,
  newRestoreState,
  recordRestoreStep,
  requireRunningRestore,
  RestoreReplaced,
  restoreMediaDetails,
  restoreProblem,
  restoreRecords,
  restoreUsers,
  undoRestore,
  type RestoreState,
} from '@/lib/backup/restore'
import config, { mediaBucket } from '@/payload.config'
import type { User } from '@/payload-types'

/**
 * One step of a restore from the admin page (see src/lib/backup/run.ts):
 * `{ step, state, ... }` → `{ state, ... }` or `{ error, state }`, where a
 * failed step's state includes what it created before failing, so the
 * browser's undo removes that too. Each step is a small batch, so a big
 * backup never meets a Worker's limits in one request. Every step that
 * writes also updates the restore's note in R2 (what it has created, and
 * that it's alive; RESTORE in src/lib/backup/restore.ts), and `heartbeat`
 * does just the latter while the browser uploads a big file. `clear`
 * removes what a restore that stopped part-way left (see
 * clearPartialRestore). Admins only; JSON only, so another site can't make
 * a browser call it.
 */
export async function POST(request: NextRequest) {
  const payload = await getPayload({ config })
  const t = await getTranslations('lib')
  const { user } = await payload.auth({ headers: request.headers })
  if (!isAdmin(user)) return Response.json({ error: t('backup.onlyAdmins') }, { status: 403 })
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({ error: t('backup.badRequest') }, { status: 415 })
  }
  const body = (await request.json()) as Record<string, unknown>
  const state = body.state as RestoreState

  /**
   * Run a writing step, then note what the restore has created so far. The
   * note is checked first: a step from a restore that was cleared, finished
   * or replaced by another must not write anything (requireRunningRestore).
   */
  const tracked = async <R extends { state: RestoreState }>(run: () => Promise<R>) => {
    await requireRunningRestore(mediaBucket, state?.restoreId, t)
    const result = await run()
    await recordRestoreStep(mediaBucket, result.state, t)
    return Response.json(result)
  }

  try {
    switch (body.step) {
      case 'start': {
        const problem = await restoreProblem(payload, (body.schema as string | null) ?? null, t)
        if (problem) return Response.json({ error: problem }, { status: 409 })
        const restoreId = await beginRestore(mediaBucket, (user as User).id, t).catch((e: Error) => e)
        if (restoreId instanceof Error) return Response.json({ error: restoreId.message }, { status: 409 })
        return Response.json({ state: newRestoreState((user as User).id, restoreId) })
      }
      case 'heartbeat':
        await recordRestoreStep(mediaBucket, { restoreId: state?.restoreId }, t)
        return Response.json({})
      case 'users':
        return await tracked(() => restoreUsers(payload, body.users as Doc[], state, { createAccounts: body.createAccounts === true }, t))
      case 'media':
        return await tracked(async () => ({
          state: await restoreMediaDetails(payload, mediaBucket, body.items as { doc: Doc; id: number; thumbnail?: string }[], state),
        }))
      case 'records': {
        const slug = body.slug as BackupSlug
        if (!RESTORE_ORDER.includes(slug) || slug === 'users' || slug === 'media') return Response.json({ error: t('backup.badRequest') }, { status: 400 })
        return await tracked(async () => ({ state: await restoreRecords(payload, slug, body.items as RecordItem[], state, t) }))
      }
      case 'finish':
        return await tracked(async () => ({ state: await finishRestore(payload, body.users as Doc[], body.kinship as never, state) }))
      case 'complete':
        return Response.json({ state: await completeRestore(mediaBucket, state, t) })
      case 'undo':
        return await tracked(() => undoRestore(payload, state, t))
      case 'end':
        await endRestore(mediaBucket, state?.restoreId)
        return Response.json({})
      case 'clear':
        return Response.json(await clearPartialRestore(payload, mediaBucket, t))
      default:
        return Response.json({ error: t('backup.badRequest') }, { status: 400 })
    }
  } catch (error) {
    // Refused before it wrote anything: nothing to note or hand back.
    if (error instanceof RestoreReplaced) return Response.json({ error: error.message }, { status: 409 })
    payload.logger.error({ err: error, step: body.step }, 'Restore step failed')
    // The steps update `state` as they go: note, and hand back, what this one did before it failed.
    if (state?.restoreId && ['users', 'media', 'records', 'finish', 'undo'].includes(String(body.step))) {
      await recordRestoreStep(mediaBucket, state, t).catch(() => {})
    }
    return Response.json({ error: error instanceof Error ? error.message : String(error), state }, { status: 500 })
  }
}
