import { describe, expect, it } from 'vitest'

import { snippet } from '@/lib/search'

describe('snippet', () => {
  it('shows the text around the first match', () => {
    const text = `${'a'.repeat(200)} Thatha took everyone to Madurai by train ${'b'.repeat(200)}`
    const s = snippet(text, 'madurai', 20)
    expect(s.startsWith('…')).toBe(true)
    expect(s.endsWith('…')).toBe(true)
    expect(s).toContain('Madurai')
    expect(s.length).toBeLessThan(60)
  })

  it('falls back to the start when there is no match', () => {
    expect(snippet('Short story', 'zzz')).toBe('Short story')
  })
})
