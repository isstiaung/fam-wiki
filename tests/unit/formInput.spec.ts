import { describe, expect, it } from 'vitest'

import { text } from '@/app/(frontend)/formInput'

const form = (value: string) => {
  const data = new FormData()
  data.set('body', value)
  return data
}

describe('text from a form', () => {
  // Browsers send every line break in a form value as CR LF. Left in, the
  // Markdown import reads an article's paragraphs after a heading as one.
  it('reads line breaks as plain newlines, however the browser sent them', () => {
    expect(text(form('# Title\r\n\r\nOne.\r\n\r\nTwo.'), 'body')).toBe('# Title\n\nOne.\n\nTwo.')
    expect(text(form('a\rb'), 'body')).toBe('a\nb')
    expect(text(form('a\nb'), 'body')).toBe('a\nb')
  })

  it('trims and caps the length', () => {
    expect(text(form('  hello  '), 'body')).toBe('hello')
    expect(text(form('abcdef'), 'body', 3)).toBe('abc')
    expect(text(new FormData(), 'body')).toBe('')
  })
})
