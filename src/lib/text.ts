/**
 * Text helpers that work in every script the family writes in. Indian scripts
 * write one letter as a consonant plus vowel signs (கா, सु, వెం), so cutting
 * by code point splits a letter: these cut by grapheme cluster instead.
 */

const graphemes = (text: string) =>
  [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((s) => s.segment)

/** Generational suffixes: after a name, not someone's initial. */
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i

/**
 * The sign that joins a consonant to the next one (virama; Tamil's pulli)
 * in the Indian scripts. Unicode's grapheme rules keep such a cluster
 * together in some scripts (श्री) but not in Tamil or Kannada, where ஸ்ரீ
 * comes apart as ஸ் and ரீ.
 */
const JOINER = /[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0BCD\u0C4D\u0CCD\u0D4D\u0DCA]$/

/** A word's first letter as a reader sees it: a consonant cluster it starts with stays whole (ஸ்ரீ, க்ஷ, ப்ரி). */
function firstLetter(word: string): string {
  const letters = graphemes(word.replace(/^[^\p{Letter}\p{Number}]+/u, ''))
  let first = letters[0] ?? ''
  for (let i = 1; i < letters.length && i < 3 && JOINER.test(first); i++) first += letters[i]
  return first
}

/**
 * Initials for an avatar: the first letter of the first and last words, so
 * "K. R. Srinivasan" is KS, "सुशीला देवी" is सुदे and "Jo" is J. A suffix
 * after the name is left out ("Ravi Kumar Jr." is RK), but the same letters
 * as the first word are the name ("IV Reddy" is IR).
 */
export function initials(name: string): string {
  const words = name
    .split(/\s+/)
    .filter((word) => /[\p{Letter}\p{Number}]/u.test(word))
    .filter((word, i) => i === 0 || !SUFFIX.test(word))
  if (!words.length) return '?'
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : words
  return picked.map(firstLetter).join('').toLocaleUpperCase()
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
