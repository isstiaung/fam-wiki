import { decodeJwt, decodeProtectedHeader, exportPKCS8, exportSPKI, generateKeyPair, importSPKI, jwtVerify } from 'jose'
import { beforeAll, describe, expect, it } from 'vitest'

import {
  accessToken,
  readGoogleSheet,
  serviceAccountFromEnv,
  serviceAccountJwt,
  SHEETS_SCOPE,
  SheetError,
  sheetErrorMessage,
  spreadsheetId,
  TOKEN_URL,
  valuesToCsv,
  type Fetcher,
  type ServiceAccount,
} from '@/lib/import/googleSheets'
import { planImport } from '@/lib/import/plan'
import { planSheet } from '@/lib/import/source'
import { t } from './translator'

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'
const LINK = `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`
const NOW = new Date('2026-11-10T08:00:00Z')

let account: ServiceAccount
let publicKey: string

beforeAll(async () => {
  const keys = await generateKeyPair('RS256', { extractable: true })
  account = { email: 'family-wiki@example-project.iam.gserviceaccount.com', privateKey: await exportPKCS8(keys.privateKey) }
  publicKey = await exportSPKI(keys.publicKey)
})

interface Call {
  url: string
  init?: RequestInit
}

/** A pretend Google: the token endpoint and the two Sheets calls. */
function fakeGoogle(
  tabs: Record<string, unknown[][]>,
  { status = 200, tokenStatus = 200 }: { status?: number; tokenStatus?: number } = {},
): { fetcher: Fetcher; calls: Call[] } {
  const calls: Call[] = []
  const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'Content-Type': 'application/json' } })
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, init })
    if (url === TOKEN_URL) {
      return tokenStatus === 200
        ? json({ access_token: 'ya29.test', token_type: 'Bearer', expires_in: 3600 })
        : json({ error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }, tokenStatus)
    }
    if (status === 4031) {
      // What Google says when the project hasn't enabled the Sheets API.
      return json(
        {
          error: {
            code: 403,
            message: 'Google Sheets API has not been used in project 123 before or it is disabled.',
            status: 'PERMISSION_DENIED',
            details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED' }],
          },
        },
        403,
      )
    }
    if (status !== 200) return json({ error: { code: status } }, status)
    const u = new URL(url)
    if (u.pathname === `/v4/spreadsheets/${ID}`) {
      return json({ sheets: Object.keys(tabs).map((title) => ({ properties: { title } })) })
    }
    if (u.pathname === `/v4/spreadsheets/${ID}/values:batchGet`) {
      const ranges = u.searchParams.getAll('ranges')
      return json({
        spreadsheetId: ID,
        valueRanges: ranges.map((range) => ({ range, majorDimension: 'ROWS', values: tabs[range.slice(1, -1)] })),
      })
    }
    return json({}, 404)
  }
  return { fetcher, calls }
}

// The template's tabs as the API returns them: empty cells at the end of a row are left out.
const PEOPLE = [
  ['key', 'given_name', 'family_name', 'display_name', 'nicknames', 'gender', 'birth_date', 'birth_order', 'death_date', 'is_living', 'father_key', 'mother_key', 'parent_kind', 'native_place', 'current_city'],
  ['thatha', 'Venkatesan', '', '', 'Thatha', 'M', '1928', '', 'c. 2005', 'no', '', '', '', 'Madurai'],
  ['paati', 'Kamakshi', '', '', 'Paati', 'F', '1932', '', '', 'yes', '', '', '', 'Madurai', 'Chennai'],
  ['ravi', 'Ravi', '', '', '', 'M', '1955', '1', '', 'yes', 'thatha', 'paati', 'biological', '', 'Bengaluru'],
]
const PARTNERSHIPS = [
  ['person_key', 'partner_key', 'order', 'start_date', 'end_date', 'end_reason'],
  ['thatha', 'paati', '1', '1950', 'c. 2005', 'death'],
]

describe('Google Sheets', () => {
  it('finds the spreadsheet id in a link', () => {
    expect(spreadsheetId(LINK)).toBe(ID)
    expect(spreadsheetId(`https://docs.google.com/spreadsheets/u/1/d/${ID}/edit?usp=sharing`)).toBe(ID)
    expect(spreadsheetId(ID)).toBe(ID)
    expect(spreadsheetId('https://example.com/sheet')).toBeNull()
    expect(spreadsheetId('')).toBeNull()
  })

  it('reads the service account from the environment, off when unset', () => {
    expect(serviceAccountFromEnv({})).toBeNull()
    expect(serviceAccountFromEnv({ GOOGLE_SERVICE_ACCOUNT_EMAIL: 'a@b.iam.gserviceaccount.com' })).toBeNull()
    expect(
      serviceAccountFromEnv({
        GOOGLE_SERVICE_ACCOUNT_EMAIL: ' a@b.iam.gserviceaccount.com ',
        GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n',
      }),
    ).toEqual({ email: 'a@b.iam.gserviceaccount.com', privateKey: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----' })
  })

  it('signs the JWT Google asks for', async () => {
    const jwt = await serviceAccountJwt(account, NOW)
    expect(decodeProtectedHeader(jwt)).toEqual({ alg: 'RS256', typ: 'JWT' })
    const iat = NOW.getTime() / 1000
    expect(decodeJwt(jwt)).toEqual({
      iss: account.email,
      scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp: iat + 3600,
    })
    // Signed with the account's key.
    await expect(jwtVerify(jwt, await importSPKI(publicKey, 'RS256'), { currentDate: NOW })).resolves.toBeTruthy()
  })

  it('trades the JWT for an access token', async () => {
    const { fetcher, calls } = fakeGoogle({})
    expect(await accessToken(account, fetcher, NOW)).toBe('ya29.test')
    expect(calls[0].url).toBe('https://oauth2.googleapis.com/token')
    expect(calls[0].init?.method).toBe('POST')
    expect((calls[0].init?.headers as Record<string, string>)['Content-Type']).toBe('application/x-www-form-urlencoded')
    const body = new URLSearchParams(String(calls[0].init?.body))
    expect(body.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    expect(decodeJwt(body.get('assertion')!).scope).toBe(SHEETS_SCOPE)
  })

  it('reads the People and Partnerships tabs into the same plan as the CSV files', async () => {
    const { fetcher, calls } = fakeGoogle({ People: PEOPLE, Partnerships: PARTNERSHIPS, Notes: [['anything']] })
    const tabs = await readGoogleSheet(LINK, account, fetcher, NOW)
    for (const call of calls.slice(1)) expect((call.init?.headers as Record<string, string>).Authorization).toBe('Bearer ya29.test')
    expect(new URL(calls[2].url).searchParams.getAll('ranges')).toEqual(["'People'", "'Partnerships'"])

    const fromGoogle = await planSheet(async () => tabs, t)
    // What File → Download → CSV gives for the same tabs: every row full width.
    const csv = (rows: string[][]) => `${rows.map((r) => [...r, ...Array(rows[0].length - r.length).fill('')].join(',')).join('\n')}\n`
    const fromCsv = planImport(csv(PEOPLE), t, csv(PARTNERSHIPS))
    expect(fromGoogle.errors).toEqual([])
    expect(fromGoogle).toEqual(fromCsv)
    expect(fromGoogle.people.map((p) => p.key)).toEqual(['thatha', 'paati', 'ravi'])
    expect(fromGoogle.partnerships).toHaveLength(1)
  })

  it('pads short rows and quotes cells with commas', () => {
    expect(valuesToCsv([['key', 'given_name', 'native_place'], ['a', 'Anu'], ['b', 'Bala', 'Kumbakonam, Tanjore']])).toBe(
      'key,given_name,native_place\r\na,Anu,\r\nb,Bala,"Kumbakonam, Tanjore"',
    )
    expect(valuesToCsv(undefined)).toBe('')
  })

  it('treats the Partnerships tab as optional and finds tabs whatever their case', async () => {
    const { fetcher } = fakeGoogle({ people: PEOPLE })
    const tabs = await readGoogleSheet(LINK, account, fetcher, NOW)
    expect(tabs.partnerships).toBe('')
    expect(planImport(tabs.people, t).people).toHaveLength(3)
  })

  it('checks the columns like a CSV file', async () => {
    const { fetcher } = fakeGoogle({ People: [['key', 'given_name', 'notes'], ['a', 'Anu', 'likes music']] })
    const plan = await planSheet(() => readGoogleSheet(LINK, account, fetcher, NOW), t)
    expect(plan.warnings).toEqual([t('import.unknownColumns', { sheet: 'People', columns: 'notes' })])
    const { fetcher: noKeys } = fakeGoogle({ People: [['name', 'given_name'], ['x', 'Anu']] })
    const missing = await planSheet(() => readGoogleSheet(LINK, account, noKeys, NOW), t)
    expect(missing.errors).toContain(t('import.missingKey', { where: t('import.where', { sheet: 'people', row: '2' }) }))
  })

  it('explains the usual problems in plain words', async () => {
    const reason = async (link: string, fetcher: Fetcher) => {
      const error = await readGoogleSheet(link, account, fetcher, NOW).catch((e) => e)
      expect(error).toBeInstanceOf(SheetError)
      return (error as SheetError).message
    }
    expect(await reason('https://example.com/not-a-sheet', fakeGoogle({}).fetcher)).toBe('badLink')
    expect(await reason(LINK, fakeGoogle({}, { status: 403 }).fetcher)).toBe('notShared')
    expect(await reason(LINK, fakeGoogle({}, { status: 4031 }).fetcher)).toBe('apiDisabled')
    expect(await reason(LINK, fakeGoogle({}, { status: 404 }).fetcher)).toBe('notFound')
    expect(await reason(LINK, fakeGoogle({}, { status: 500 }).fetcher)).toBe('googleError')
    expect(await reason(LINK, fakeGoogle({}, { tokenStatus: 400 }).fetcher)).toBe('tokenRefused')
    expect(await reason(LINK, fakeGoogle({ Sheet1: PEOPLE }).fetcher)).toBe('noPeopleTab')
    const badKey = await readGoogleSheet(LINK, { ...account, privateKey: 'not a key' }, fakeGoogle({}).fetcher, NOW).catch((e) => e)
    expect(badKey.message).toBe('badKey')

    expect(sheetErrorMessage(new SheetError('notShared'), t, account)).toBe(
      `The wiki can’t open that sheet. Share it with ${account.email} (Viewer) and try again.`,
    )
  })
})
