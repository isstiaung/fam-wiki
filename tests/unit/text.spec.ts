import { afterEach, describe, expect, it } from 'vitest'

import { formatDay } from '@/lib/dates'
import { slugify } from '@/lib/slug'

describe('slugify', () => {
  it('keeps Indian-script names readable', () => {
    expect(slugify('முருகன்')).toBe('முருகன்') // vowel sign and virama kept
    expect(slugify('వెంకటేశ్వర్లు')).toBe('వెంకటేశ్వర్లు')
    expect(slugify('लक्ष्मी देवी')).toBe('लक्ष्मी-देवी')
  })

  it('joins words and trims punctuation', () => {
    expect(slugify('  Kumar S. (Babu) ')).toBe('kumar-s-babu')
  })
})

describe('formatDay', () => {
  afterEach(() => {
    delete process.env.DISPLAY_TIMEZONE
  })

  it('uses the family’s time zone, not UTC', () => {
    // 20:00 UTC on 25 Oct is 01:30 on 26 Oct in India.
    expect(formatDay('2026-10-25T20:00:00Z')).toBe('26 Oct 2026')
    process.env.DISPLAY_TIMEZONE = 'UTC'
    expect(formatDay('2026-10-25T20:00:00Z')).toBe('25 Oct 2026')
  })
})
