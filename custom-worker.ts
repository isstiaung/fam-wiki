/**
 * The Worker entry point: OpenNext's generated app, plus a cron trigger
 * (see `triggers.crons` in wrangler.jsonc) that runs nightly upkeep by
 * calling the app's own /cron routes with CRON_SECRET.
 * See https://opennext.js.org/cloudflare/howtos/custom-worker
 */
// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- the file may or may not exist yet
// @ts-ignore `.open-next/worker.js` is generated at build time
import { default as handler } from './.open-next/worker.js'

type Env = CloudflareEnv & { CRON_SECRET?: string }

export default {
  fetch: handler.fetch,

  async scheduled(_event, env, ctx) {
    if (!env.CRON_SECRET) {
      console.warn('CRON_SECRET is not set; skipping nightly upkeep.')
      return
    }
    const request = new Request('https://cron.internal/cron/cleanup', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.CRON_SECRET}` },
    })
    const response: Response = await handler.fetch(request, env, ctx)
    if (!response.ok) throw new Error(`Nightly cleanup failed: ${response.status} ${await response.text()}`)
  },
} satisfies ExportedHandler<Env>
