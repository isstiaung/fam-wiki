/**
 * Create (or promote) your admin account on the family wiki on this laptop:
 * `pnpm family admin you@gmail.com`. Asks for a password, for signing in
 * locally; on the live site the same email signs in with Google instead.
 */
import { createInterface } from 'node:readline/promises'
import { getPayload } from 'payload'

import config from '@/payload.config'

if (!process.env.FAMILY_WIKI) {
  throw new Error('Run this through `pnpm family admin <email>`, so it uses your family database.')
}

const email = process.argv[2]?.trim().toLowerCase()
if (!email || !email.includes('@')) throw new Error('Usage: pnpm family admin <email>')

// Line by line, so it also works with input piped in; nothing echoed while typing.
const rl = createInterface({ input: process.stdin, terminal: Boolean(process.stdin.isTTY) })
const lines = rl[Symbol.asyncIterator]()
const ask = async (prompt: string) => {
  process.stdout.write(prompt)
  const { value } = await lines.next()
  process.stdout.write('\n')
  return String(value ?? '')
}
const password = await ask('Password for signing in on this laptop: ')
const again = await ask('Same password again: ')
rl.close()
if (password.length < 8) throw new Error('Use at least 8 characters.')
if (password !== again) throw new Error('The passwords didn’t match.')

const payload = await getPayload({ config })
const existing = (await payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 1 })).docs[0]
if (existing) {
  await payload.update({
    collection: 'users',
    id: existing.id,
    data: { role: 'admin', status: 'active', password },
    overrideAccess: true,
  })
  payload.logger.info(`${email} is now an active admin with the new password.`)
} else {
  await payload.create({
    collection: 'users',
    data: { email, password, role: 'admin', status: 'active' },
    context: { trustedSetup: true },
    overrideAccess: true,
  })
  payload.logger.info(`Created admin ${email}. Start the wiki with \`pnpm family\` and sign in.`)
}
process.exit(0)
