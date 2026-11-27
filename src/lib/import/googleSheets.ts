import { importPKCS8, SignJWT, type KeyLike } from 'jose'
import Papa from 'papaparse'

import type { LibTranslator } from '@/lib/translator'
import type { SheetTabs } from './source'

/**
 * Read the template's tabs straight from a private Google Sheet, as a Google
 * Cloud service account the admin shared the sheet with (Viewer). No Google
 * client library: it needs Node APIs Workers lack, and this is two requests.
 *
 * 1. Sign a JWT (RS256) with the service account's private key and trade it
 *    for an access token: https://developers.google.com/identity/protocols/oauth2/service-account#httprest
 * 2. Find the tabs (`spreadsheets.get` with a field mask) and read them
 *    (`spreadsheets.values.batchGet`):
 *    https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get
 *    https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/batchGet
 *
 * The values come back as rows of text, which become CSV for the same checks
 * as an uploaded file.
 */

export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly'
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets'

export interface ServiceAccount {
  email: string
  privateKey: string
}

/** Something that makes HTTP requests: `fetch`, or a fake in tests. */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>

/** The service account from the environment (Worker secrets in production), or null when not set up. */
export function serviceAccountFromEnv(env: Record<string, string | undefined> = process.env): ServiceAccount | null {
  const email = env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim()
  // Pasted from the JSON key file, the key's line breaks are often "\n" text.
  const privateKey = env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g, '\n').trim()
  return email && privateKey ? { email, privateKey } : null
}

/** The spreadsheet id from a sheet's link (or the bare id), or null. */
export function spreadsheetId(link: string): string | null {
  const text = link.trim()
  const fromUrl = /docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{20,})/.exec(text)
  if (fromUrl) return fromUrl[1]
  return /^[a-zA-Z0-9_-]{20,}$/.test(text) ? text : null
}

/** A problem worth showing the admin as it is. */
export class SheetError extends Error {}

/** The signed JWT assertion for the token request. */
export async function serviceAccountJwt(account: ServiceAccount, now = new Date()) {
  let key: KeyLike
  try {
    key = await importPKCS8(account.privateKey, 'RS256')
  } catch {
    throw new SheetError('badKey')
  }
  const iat = Math.floor(now.getTime() / 1000)
  return new SignJWT({ scope: SHEETS_SCOPE })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(account.email)
    .setAudience(TOKEN_URL)
    .setIssuedAt(iat)
    .setExpirationTime(iat + 3600)
    .sign(key)
}

/** An access token for reading sheets. */
export async function accessToken(account: ServiceAccount, fetcher: Fetcher, now = new Date()) {
  const response = await fetcher(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: await serviceAccountJwt(account, now),
    }).toString(),
  })
  const body = (await response.json().catch(() => ({}))) as { access_token?: string; error?: string }
  if (!response.ok || !body.access_token) throw new SheetError('tokenRefused')
  return body.access_token
}

/**
 * Rows of cell text as CSV. The API leaves out empty cells at the end of a
 * row, so every row is padded to the header's width first; otherwise the
 * CSV check would report "too few fields".
 */
export function valuesToCsv(values: unknown[][] | undefined): string {
  const rows = (values ?? []).map((row) => row.map((cell) => (cell == null ? '' : String(cell))))
  const width = Math.max(0, ...rows.map((r) => r.length))
  return Papa.unparse(rows.map((r) => [...r, ...Array<string>(width - r.length).fill('')]))
}

const PEOPLE_TAB = 'people'
const PARTNERSHIPS_TAB = 'partnerships'

/** A tab's name as an A1 range: quoted, so names with spaces work. */
const range = (title: string) => `'${title.replace(/'/g, "''")}'`

/**
 * The People tab, and the Partnerships tab if the sheet has one (matched by
 * name, ignoring case), as CSV.
 */
export async function readGoogleSheet(link: string, account: ServiceAccount, fetcher: Fetcher, now = new Date()): Promise<SheetTabs> {
  const id = spreadsheetId(link)
  if (!id) throw new SheetError('badLink')
  const token = await accessToken(account, fetcher, now)
  const get = async (url: string) => {
    const response = await fetcher(url, { headers: { Authorization: `Bearer ${token}` } })
    // A 403 is usually a sheet not shared with the account, but also comes
    // from a project where the Sheets API was never turned on.
    if (response.status === 403) throw new SheetError((await apiDisabled(response)) ? 'apiDisabled' : 'notShared')
    if (response.status === 404) throw new SheetError('notFound')
    if (!response.ok) throw new SheetError('googleError')
    return response.json()
  }

  const meta = (await get(`${SHEETS_API}/${id}?fields=sheets.properties.title`)) as { sheets?: { properties?: { title?: string } }[] }
  const titles = (meta.sheets ?? []).map((s) => s.properties?.title ?? '')
  const tab = (name: string) => titles.find((title) => title.trim().toLowerCase() === name)
  const people = tab(PEOPLE_TAB)
  if (!people) throw new SheetError('noPeopleTab')
  const partnerships = tab(PARTNERSHIPS_TAB)

  const ranges = [people, partnerships].filter((t): t is string => !!t)
  const query = ranges.map((r) => `ranges=${encodeURIComponent(range(r))}`).join('&')
  const data = (await get(`${SHEETS_API}/${id}/values:batchGet?${query}&valueRenderOption=FORMATTED_VALUE`)) as {
    valueRanges?: { values?: unknown[][] }[]
  }
  const [peopleValues, partnershipValues] = data.valueRanges ?? []
  return {
    people: valuesToCsv(peopleValues?.values),
    partnerships: partnerships ? valuesToCsv(partnershipValues?.values) : '',
  }
}

/** Google's "Sheets API has not been used in project … or it is disabled" error. */
async function apiDisabled(response: Response) {
  const body = (await response.json().catch((): null => null)) as {
    error?: { message?: string; details?: { reason?: string }[] }
  } | null
  return Boolean(body?.error?.details?.some((d) => d.reason === 'SERVICE_DISABLED') || /has not been used|is disabled/i.test(body?.error?.message ?? ''))
}

/** A SheetError's message for the admin, from the 'lib' translations. */
export function sheetErrorMessage(error: SheetError, t: LibTranslator, account: ServiceAccount | null) {
  return t(`import.google.${error.message as 'badLink'}`, { email: account?.email ?? '' })
}
