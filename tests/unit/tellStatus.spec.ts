import { beforeEach, describe, expect, it, vi } from 'vitest'

// The Tell the wiki actions, against one submission row in memory. Both the
// old way of writing a status (payload.update) and claim (the conditional
// UPDATE) act on the same row, and either can be made to fail.

type Row = { id: number; status: string; updatedAt: string; error: string | null; proposal: unknown; applied?: unknown; changeSet?: string }

const h = vi.hoisted(() => {
  const state = {
    row: undefined as unknown as Row,
    failApplied: false,
    clock: 0,
    calls: { apply: 0, read: 0, undo: 0, revert: 0 },
  }
  const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++state.clock * 1000).toISOString()
  const payload = {
    findByID: async () => ({ ...state.row }),
    update: async ({ where, data }: { where?: unknown; data: Record<string, unknown> }) => {
      if (data.status === 'applied' && state.failApplied) throw new Error('D1 flaked')
      if (where && state.row.status !== 'ready') return { docs: [] }
      Object.assign(state.row, data, { updatedAt: stamp() })
      return where ? { docs: [state.row] } : state.row
    },
  }
  return { state, stamp, payload }
})

vi.mock('@/lib/viewer', () => ({ requireViewer: async () => ({ payload: h.payload, user: { id: 1, role: 'admin' }, role: 'admin' }) }))
vi.mock('next/navigation.js', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: (to: string) => {
    throw Object.assign(new Error('REDIRECT'), { to })
  },
}))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/app/(frontend)/formInput', () => ({
  firstId: (formData: FormData, name: string) => String(formData.get(name) ?? '') || undefined,
  ids: (): string[] => [],
  fail: (path: string, message: string) => {
    throw Object.assign(new Error('FAIL'), { to: path, message })
  },
  publishedPeople: async (): Promise<unknown[]> => [],
  publishedPerson: async (): Promise<unknown> => undefined,
}))
vi.mock('@/lib/tell/proposal', () => ({
  MAX_INPUT_CHARS: 60_000,
  tellEnabled: () => true,
  Proposal: { safeParse: (p: unknown) => ({ success: true, data: p }) },
}))
vi.mock('@/lib/tell/review', () => ({
  Decisions: { safeParse: (d: unknown) => ({ success: true, data: d }) },
  planTelling: () => ({ errors: [] as string[], warnings: [] as string[] }),
}))
vi.mock('@/lib/tell/submit', () => ({
  readSubmission: async () => {
    h.state.calls.read++
  },
  transcriptOf: () => '',
}))
vi.mock('@/lib/tell/apply', () => ({
  loadSnapshot: async () => ({}),
  prepareTelling: async () => ({ changeSet: 'tell-1', counts: {}, updated: [] as unknown[] }),
  applyTelling: async () => {
    h.state.calls.apply++
    return { changeSet: 'tell-1', counts: {}, updated: [] as unknown[] }
  },
  undoTelling: async () => {
    h.state.calls.undo++
    await new Promise((resolve) => setTimeout(resolve, 5))
    return { warnings: [] as string[] }
  },
  refuseWhilePending: async () => {},
  revertTelling: async () => {
    h.state.calls.revert++
    return { warnings: [] as string[] }
  },
  UndoRefused: class extends Error {},
  RevertFailed: class extends Error {},
}))
vi.mock('@/lib/stateMachine', async (original) => {
  const real = await original<typeof import('@/lib/stateMachine')>()
  return {
    ...real,
    claim: async (
      _payload: unknown,
      machine: { events: Record<string, { from: string[]; to: string }> },
      event: string,
      opts: { from?: string[]; unchangedSince?: string; set?: Record<string, unknown> },
    ) => {
      if (event === 'applied' && h.state.failApplied) throw new Error('D1 flaked')
      const t = machine.events[event]
      const allowed = (opts.from ?? t.from).filter((s) => t.from.includes(s))
      if (!allowed.includes(h.state.row.status)) return false
      if (opts.unchangedSince && opts.unchangedSince !== h.state.row.updatedAt) return false
      Object.assign(h.state.row, opts.set ?? {}, { status: t.to, updatedAt: h.stamp() })
      return true
    },
  }
})

const { applyReview, readAgain, undoSubmission } = await import('@/app/(frontend)/tell/actions')
const { proposalStamp, tellView } = await import('@/lib/tell/status')

const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [k, v] of Object.entries(fields)) data.set(k, v)
  return data
}
/** Run an action that ends in a redirect or fail(); returns where it went. */
const settle = async (run: Promise<unknown>) =>
  run.then(
    (value) => ({ value }),
    (e: Error & { to?: string; message: string }) => ({ to: e.to, message: e.message }),
  )

const PROPOSAL = { summary: 'Selvi and Nila' }

beforeEach(() => {
  h.state.row = { id: 7, status: 'ready', updatedAt: h.stamp(), error: null, proposal: PROPOSAL }
  h.state.failApplied = false
  h.state.calls = { apply: 0, read: 0, undo: 0, revert: 0 }
})

describe('applying a submission', () => {
  it('never offers it for applying again once it was applied, even if recording that fails', async () => {
    h.state.failApplied = true
    await settle(applyReview({ errors: [], warnings: [] }, form({ id: '7', decisions: '{}', proposal: proposalStamp(PROPOSAL) })))
    expect(h.state.calls.apply).toBe(1)
    expect(h.state.row.status).not.toBe('ready')
  })

  it('refuses ticks made against a proposal that has been read again since', async () => {
    const result = await settle(applyReview({ errors: [], warnings: [] }, form({ id: '7', decisions: '{}', proposal: proposalStamp({ summary: 'older' }) })))
    expect(h.state.calls.apply).toBe(0)
    expect(h.state.row.status).toBe('ready')
    expect(JSON.stringify(result)).toMatch(/readAgainSince/)
  })

  it('offers to put back what an apply wrote once it has stopped part-way', () => {
    const now = Date.parse(h.state.row.updatedAt)
    const applying = { ...h.state.row, status: 'applying' as const }
    expect(tellView(applying, now + 10_000)).toMatchObject({ busy: true, stuck: false, actions: [] })
    expect(tellView(applying, now + 10 * 60_000)).toMatchObject({ busy: false, stuck: true, actions: ['recover'] })
  })
})

describe('reading again', () => {
  it('doesn’t start a second read while Claude is still reading it', async () => {
    h.state.row.status = 'reading'
    h.state.row.updatedAt = new Date().toISOString()
    await settle(readAgain(form({ id: '7' })))
    expect(h.state.calls.read).toBe(0)
  })

  it('reads one again whose read stopped part-way (quiet for a quarter of an hour)', async () => {
    h.state.row.status = 'reading'
    h.state.row.updatedAt = new Date(Date.now() - 20 * 60_000).toISOString()
    await settle(readAgain(form({ id: '7' })))
    expect(h.state.calls.read).toBe(1)
  })

  it('reads a failed one again', async () => {
    h.state.row.status = 'failed'
    await settle(readAgain(form({ id: '7' })))
    expect(h.state.calls.read).toBe(1)
  })
})

describe('undoing', () => {
  it('runs once when two tabs ask at the same moment', async () => {
    h.state.row.status = 'applied'
    h.state.row.applied = { changeSet: 'tell-1', counts: {}, updated: [] }
    await Promise.all([settle(undoSubmission(form({ id: '7' }))), settle(undoSubmission(form({ id: '7' })))])
    expect(h.state.calls.undo).toBe(1)
    expect(h.state.row.status).toBe('undone')
  })
})

describe('the TELL machine', () => {
  it('declares every status the collection stores, and only those', async () => {
    const { TellSubmissions } = await import('@/collections/TellSubmissions')
    const { TELL } = await import('@/lib/tell/status')
    const field = TellSubmissions.fields.find((f) => 'name' in f && f.name === 'status') as { options: { value: string }[] }
    expect(field.options.map((o) => o.value).sort()).toEqual([...TELL.states].sort())
  })

  it('shows each state with what can be done next', () => {
    const now = Date.parse('2026-06-01T12:00:00.000Z')
    const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString()
    const view = (status: string, minutesAgo = 0, error: string | null = null) =>
      tellView({ id: 1, status: status as never, updatedAt: at(minutesAgo), error }, now)
    expect(view('reading')).toMatchObject({ busy: true, actions: [] })
    expect(view('reading', 20)).toMatchObject({ stuck: true, actions: ['readAgain'] })
    expect(view('failed', 0, 'refused').actions).toEqual(['readAgain'])
    expect(view('ready').actions).toEqual(['readAgain', 'review'])
    expect(view('applying', 0, 'rollback failed')).toMatchObject({ stuck: true, actions: ['recover'] })
    expect(view('applied').actions).toEqual(['undo'])
    expect(view('undoing')).toMatchObject({ busy: true, actions: [] })
    expect(view('undoing', 5)).toMatchObject({ stuck: true, actions: ['finishUndo'] })
    expect(view('undone')).toMatchObject({ busy: false, stuck: false, actions: [] })
  })
})
