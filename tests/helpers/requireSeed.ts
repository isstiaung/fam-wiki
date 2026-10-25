import { getPayload } from 'payload'

import config from '../../src/payload.config.js'

/**
 * The e2e tests create and delete records in whatever database the dev
 * server uses. Refuse to run unless it's the dev seed, so they can never be
 * pointed at real family data by mistake.
 */
export default async function requireSeed() {
  const payload = await getPayload({ config })
  const [accounts, sample] = await Promise.all([
    payload.count({
      collection: 'users',
      where: { email: { in: ['admin@family.local', 'member@family.local'] } },
    }),
    payload.count({ collection: 'people', where: { givenName: { in: ['Venkatesan', 'Kavya', 'Shankar'] } } }),
  ])
  if (accounts.totalDocs < 2 || sample.totalDocs < 3) {
    throw new Error(
      'e2e tests need the dev seed (pnpm seed) and refuse to run against any other database.',
    )
  }
}
