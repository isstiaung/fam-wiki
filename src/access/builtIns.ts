import { Forbidden, type SanitizedConfig } from 'payload'

import { isAdmin } from '@/access'

/**
 * Payload adds collections of its own after ours: document locks and saved
 * preferences for its admin panel, its key-value store. Their rule is
 * Payload's: any signed-in account, which here included an account an admin
 * had removed (set back to pending) whose session was still alive, and every
 * member. The preferences' own endpoints (`/api/payload-preferences/<key>`)
 * don't go through access rules at all.
 *
 * They exist for the admin panel, so they follow its rule: only an account
 * that may open it (an active admin, as Users' `access.admin`). Applied to
 * every collection that isn't one of ours, and to every endpoint of those, so
 * one Payload adds in a later version starts closed. Nothing here is reached
 * by the wiki's own pages, and the Local API with `overrideAccess` (the
 * merge record in `payload-kv`) is untouched.
 *
 * Payload has no setting for this (the collections are added after plugins
 * run), hence changing the built config: `buildConfig(…).then(…)` in
 * src/payload.config.ts.
 */
export function adminPanelOnly(config: SanitizedConfig, ours: readonly string[]): SanitizedConfig {
  for (const collection of config.collections) {
    if (ours.includes(collection.slug)) continue

    const access = collection.access as unknown as Record<string, (args: { req: { user: unknown } }) => unknown>
    for (const [operation, allowed] of Object.entries(access)) {
      access[operation] = (args) => (isAdmin(args.req.user) ? allowed(args) : false)
    }

    if (!collection.endpoints) continue
    // New objects: the standard endpoints are shared between collections.
    collection.endpoints = collection.endpoints.map((endpoint) => ({
      ...endpoint,
      handler: (req) => {
        if (!isAdmin(req.user)) throw new Forbidden(req.t)
        return endpoint.handler(req)
      },
    }))
  }
  return config
}
