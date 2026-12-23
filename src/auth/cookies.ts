/**
 * Whether cookies are marked `Secure` (sent over https only). On the live
 * site always, so a request that somehow goes out over plain http (a typed
 * address, a link, someone on the same Wi-Fi redirecting it) doesn't carry
 * the session. Payload's default is off.
 *
 * Decided by where the site says it is served (SERVER_URL), since that is
 * what a browser sees: https is always Secure, and a production build with no
 * address, or any http address that isn't this machine's, is treated as live
 * (it fails safe). Plain http on localhost stays usable: development, the
 * tests, and a production build tried locally.
 */
export function secureCookies(env: Record<string, string | undefined> = process.env): boolean {
  const url = (env.SERVER_URL ?? '').trim().toLowerCase()
  if (url.startsWith('https://')) return true
  const thisMachine = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(url)
  return env.NODE_ENV === 'production' && !thisMachine
}
