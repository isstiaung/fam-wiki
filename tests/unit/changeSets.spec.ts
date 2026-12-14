import { describe, expect, it } from 'vitest'

import { isOwnPhotoBatch, isVersionMarker, MERGED, originOf, parsePhotoBatch, photoBatch, RESTORED } from '@/lib/changeSets'

describe('change sets and origins', () => {
  it('takes an origin only from change sets that say where records came from', () => {
    expect(originOf('tell-1b2c')).toBe('tell-1b2c')
    expect(originOf('import-9f')).toBe('import-9f')
    expect(originOf('photos-2-abcdef12')).toBe('photos-2-abcdef12')
    // A member's new person and links: a review group, not a source.
    expect(originOf('3f1c2d4e-0000-4000-8000-000000000000')).toBeNull()
    expect(originOf(RESTORED)).toBeNull()
    expect(originOf(null)).toBeNull()
  })

  it('knows the version markers', () => {
    expect([RESTORED, MERGED, 'tell-1', null].map(isVersionMarker)).toEqual([true, true, false, false])
  })

  it('names a photo batch after its uploader, and reads it back', () => {
    const set = photoBatch(2, 'b1e2c3d4-aaaa')!
    expect(set).toBe('photos-2-b1e2c3d4-aaaa')
    expect(parsePhotoBatch(set)).toEqual({ userId: '2', batch: 'b1e2c3d4-aaaa' })
    expect(isOwnPhotoBatch(set, 2)).toBe(true)
    expect(isOwnPhotoBatch(set, 3)).toBe(false)
    expect(isOwnPhotoBatch('photos-22-b1e2c3d4', 2)).toBe(false)
    expect(photoBatch(2, '../x')).toBeUndefined()
  })
})

describe('import states', () => {
  it('calls an import that has gone quiet stopped', async () => {
    const { importState, IMPORT_QUIET_MS } = await import('@/lib/import/status')
    const now = Date.parse('2026-06-01T12:00:00.000Z')
    const ago = (ms: number) => new Date(now - ms).toISOString()
    expect(importState({ status: 'applying', updatedAt: ago(1000) }, now)).toBe('applying')
    expect(importState({ status: 'applying', updatedAt: ago(IMPORT_QUIET_MS + 1000) }, now)).toBe('stopped')
    expect(importState({ status: 'done', updatedAt: ago(IMPORT_QUIET_MS * 10) }, now)).toBe('done')
    expect(importState({ status: 'undoing', updatedAt: ago(IMPORT_QUIET_MS * 10) }, now)).toBe('undoing')
  })
})
