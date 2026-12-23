import { afterEach, describe, expect, it } from 'vitest'

import { formatDay } from '@/lib/dates'
import { slugify } from '@/lib/slug'
import { initials, shorten } from '@/lib/text'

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

describe('initials', () => {
  it('takes the first letter of the first and last words', () => {
    expect(initials('Venkata Satya Sai Lakshmi Narasimha Rao Chilakamarthi')).toBe('VC')
    expect(initials('K. R. Srinivasan')).toBe('KS')
    expect(initials('Jo')).toBe('J')
    expect(initials('dana')).toBe('D')
    expect(initials('  Sam   Lee ')).toBe('SL')
    expect(initials('Christopher Montgomery III')).toBe('CM')
  })

  it('keeps vowel signs with their letter', () => {
    expect(initials('सुशीला देवी')).toBe('सुदे')
    expect(initials('వెంకటేశ్వర్లు')).toBe('వెం')
    expect(initials('கமலா')).toBe('க')
  })

  it('drops a generational suffix only after a name', () => {
    expect(initials('Ravi Kumar Jr.')).toBe('RK')
    expect(initials('Ravi II')).toBe('R')
    // First, those letters are the name (or all of it), not a suffix.
    expect(initials('IV Reddy')).toBe('IR')
    expect(initials('Sr Lakshmi Narayanan')).toBe('SN')
    expect(initials('Jr')).toBe('J')
    expect(initials('Iv')).toBe('I')
  })

  it('keeps a consonant cluster at the start of a word whole', () => {
    // Tamil writes these with a pulli, which splits them into two "letters": ஸ்ரீ is not ஸ்.
    expect(initials('ஸ்ரீனிவாசன் ராமன்')).toBe('ஸ்ரீரா')
    expect(initials('க்ஷத்ரியன்')).toBe('க்ஷ')
    expect(initials('ஸ்ரீ')).toBe('ஸ்ரீ')
    expect(initials('ப்ரியா குமார்')).toBe('ப்ரிகு')
    expect(initials('ಶ್ರೀನಿವಾಸ')).toBe('ಶ್ರೀ')
    // A pulli inside or at the end of a word is its own letter, and one-letter words stay one letter.
    expect(initials('அக்கா')).toBe('அ')
    expect(initials('श्रीनिवास राव')).toBe('श्रीरा')
  })

  it('falls back when there are no letters', () => {
    expect(initials('')).toBe('?')
    expect(initials(' … ')).toBe('?')
  })
})

describe('shorten', () => {
  it('leaves short text alone', () => {
    expect(shorten('Jo', 60)).toBe('Jo')
  })

  it('cuts at a space and marks the cut', () => {
    expect(shorten('The whole family outside the Luz Church Road house', 30)).toBe('The whole family outside the…')
  })

  it('never splits a letter', () => {
    expect(shorten('सुशीला देवी', 3)).toBe('सुशी…')
  })
})
