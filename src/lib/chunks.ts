/**
 * D1 allows at most 100 bound parameters per query. Payload binds every value
 * of an `in` filter, a relationship's ids twice, plus a few for the rest of
 * the query, so 90 already fails ("too many SQL variables"). Split long id
 * lists with this; a query that lists them in two filters takes `MAX_IN / 2`.
 * https://developers.cloudflare.com/d1/platform/limits/
 */
export const MAX_IN = 40

export function chunks<T>(items: T[], size = MAX_IN): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}
