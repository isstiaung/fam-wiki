/**
 * D1 allows at most 100 bound parameters per query, and Payload binds every
 * value of an `in` filter (plus a few for the rest of the query). Local
 * Miniflare doesn't enforce the limit, so it only bites in production: split
 * long id lists with this.
 * https://developers.cloudflare.com/d1/platform/limits/
 */
export const MAX_IN = 90

export function chunks<T>(items: T[], size = MAX_IN): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}
