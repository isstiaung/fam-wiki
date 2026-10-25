/**
 * A readable URL slug. Keeps letters, combining marks and digits from any
 * script — Tamil, Telugu and Devanagari vowel signs and viramas are marks, so
 * dropping them would mangle names — and joins everything else with dashes.
 */
export function slugify(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Mark}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
}
