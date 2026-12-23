/**
 * What a stranger who finds a freshly deployed, still empty site can do, and
 * what the owner's first Google sign-in then makes of it (for
 * googleSignIn.e2e.spec.ts, against a scratch LOCAL_STATE_PATH with
 * BOOTSTRAP_ADMIN_EMAIL set to the owner's email):
 *
 *   pnpm payload run tests/helpers/firstRegister.ts <owner email> <stranger's password>
 *
 * Runs Payload's own first-register operation (what POST
 * /api/users/first-register calls), then the owner's sign-in through the
 * OAuth plugin's real callback with Google stubbed. Prints one JSON line.
 */
import { createLocalReq, getPayload, registerFirstUserOperation } from 'payload'

import config from '../../src/payload.config.js'
import { account, passwordOpens, signInWithGoogle } from './google'

const [email, password] = process.argv.slice(2)
if (!email || !password) {
  console.error('Usage: pnpm payload run tests/helpers/firstRegister.ts <owner email> <password>')
  process.exit(1)
}
if (!process.env.LOCAL_STATE_PATH) throw new Error('Only against a scratch site (LOCAL_STATE_PATH), never the dev database.')

const payload = await getPayload({ config })
if ((await payload.count({ collection: 'users' })).totalDocs) throw new Error('First-register only exists on a site with no accounts.')

const brief = async () => {
  const row = await account(payload, email)
  return row ? { role: row.role, status: row.status, sessions: row.sessions?.length ?? 0 } : null
}

let registerError: string | null = null
try {
  await registerFirstUserOperation({
    collection: payload.collections.users,
    data: { email, password, role: 'admin', status: 'active' } as never,
    req: await createLocalReq({}, payload),
  })
} catch (error) {
  registerError = error instanceof Error ? error.message : String(error)
}
const afterRegister = await brief()

const signIn = await signInWithGoogle(payload, { email, sub: 'google-owner' })
const afterSignIn = await brief()
const strangersPassword = await passwordOpens(payload, email, password)

console.log(`RESULT ${JSON.stringify({ registerError, afterRegister, signIn: { location: signIn.location, cookie: Boolean(signIn.cookie) }, afterSignIn, strangersPassword })}`)
process.exit(0)
