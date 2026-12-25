import type { Pool } from 'pg'
import { sendDueAlert, type SendMail } from './alerts'
import { purgeExpired } from './deliveries'

const ALERT_INTERVAL_MS = 60_000
const PURGE_INTERVAL_MS = 3600_000

/** Travaux périodiques ; renvoie de quoi les arrêter, une fois le travail en cours terminé. */
export function startJobs(pool: Pool, send: SendMail, publicUrl: string): () => Promise<void> {
  let stopped = false
  const timers = new Set<NodeJS.Timeout>()
  const running = new Set<Promise<void>>()
  const later = (run: () => Promise<number>, delay: number) => {
    if (stopped) return
    const timer = setTimeout(() => {
      timers.delete(timer)
      const work = run().then((next) => {
        running.delete(work)
        later(run, next)
      })
      running.add(work)
    }, delay)
    timers.add(timer)
  }
  const failed = (what: string, error: unknown) =>
    console.error(`[mailbox] ${what} :`, error instanceof Error ? error.message : 'erreur inconnue')

  later(async () => {
    await sendDueAlert(pool, send, publicUrl).catch((error: unknown) => failed('Alerte non envoyée', error))
    return ALERT_INTERVAL_MS
  }, 5_000)
  later(async () => {
    await purgeExpired(pool).catch((error: unknown) => failed('Effacement à échéance non fait', error))
    return PURGE_INTERVAL_MS
  }, 10_000)

  return async () => {
    stopped = true
    timers.forEach(clearTimeout)
    await Promise.all(running)
  }
}
