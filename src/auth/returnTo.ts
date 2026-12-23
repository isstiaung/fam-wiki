export const RETURN_TO_COOKIE = 'fw_return_to'

const BASE = 'http://family.invalid'

/**
 * A same-site path to send someone back to after signing in, or "/".
 * Resolved with the WHATWG URL parser — the same one browsers use, which
 * strips tabs and newlines and treats "\\" like "/" — and kept only if it
 * stays on our origin and still reads as a path afterwards, so sign-in can't
 * become an open redirect.
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value || !value.startsWith('/')) return '/'
  let url: URL
  try {
    url = new URL(value, BASE)
  } catch {
    return '/'
  }
  if (url.origin !== BASE) return '/'
  const path = url.pathname + url.search + url.hash
  // The parser drops "/./" and "/../", so "/.//evil.com" comes out as
  // "//evil.com": a path here, another site in a Location header.
  if (/^\/[/\\]/.test(path)) return '/'
  if (/^\/(login|auth\/|api\/)/.test(url.pathname)) return '/'
  return path
}

export function readCookie(cookieHeader: string | null | undefined, name: string): string | undefined {
  for (const part of (cookieHeader ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return decodeURIComponent(rest.join('='))
  }
  return undefined
}
