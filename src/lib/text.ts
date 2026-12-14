/**
 * Text helpers that work in every script the family writes in. Indian scripts
 * write one letter as a consonant plus vowel signs (கா, सु, వెం), so cutting
 * by code point splits a letter: these cut by grapheme cluster instead.
 */

const graphemes = (text: string) =>
  [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((s) => s.segment)

/** Generational suffixes, never someone's initial. */
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i

/**
 * Initials for an avatar: the first letter of the first and last words, so
 * "K. R. Srinivasan" is KS, "सुशीला देवी" is सुदे and "Jo" is J.
 */
export function initials(name: string): string {
  const words = name
    .split(/\s+/)
    .filter((word) => /[\p{Letter}\p{Number}]/u.test(word) && !SUFFIX.test(word))
  if (!words.length) return '?'
  const first = (word: string) => graphemes(word.replace(/^[^\p{Letter}\p{Number}]+/u, ''))[0] ?? ''
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : words
  return picked.map(first).join('').toLocaleUpperCase()
}

/**
 * At most `max` letters, ending in "…" when cut: at a space if there is one
 * near the end, and never inside a letter.
 */
export function shorten(text: string, max: number): string {
  const letters = graphemes(text)
  if (letters.length <= max) return text
  const cut = letters.slice(0, max - 1).join('')
  const space = cut.search(/\s\S*$/)
  return `${(space > cut.length * 0.7 ? cut.slice(0, space) : cut).trimEnd()}…`
}
