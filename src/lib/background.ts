import { getCloudflareContext } from '@opennextjs/cloudflare'

/**
 * Run work after the response is sent. On Workers this uses `waitUntil` so
 * the isolate stays alive; elsewhere (dev, scripts) the promise just runs.
 * Failures are the task's own responsibility to log.
 */
export function runInBackground(task: Promise<unknown>) {
  try {
    getCloudflareContext().ctx.waitUntil(task)
  } catch {
    void task
  }
}
