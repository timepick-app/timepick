import { z } from 'zod'
import { scrubEvent, stripQueryString, type ErrorTracking } from '@timepick/shared'
import { getMailboxUrl } from '../config/mailbox'
import { readSentryEnv } from '../config/sentry'
import { query, withTransaction } from '../db'
import { readTransmission } from './feedback-forward.service'
import { postError } from './mailbox.client'
import { readRegistrations, recordRefusal } from './mailbox-registration.service'

/**
 * Erreurs techniques transmises à l'équipe TimePick par la boîte aux lettres,
 * si un administrateur l'a accepté et que l'exploitant n'a pas son propre suivi
 * (`SENTRY_DSN`). L'accord est relu en base à chaque erreur : un retrait vaut
 * aussitôt, onglets ouverts et autres conteneurs compris. Rien n'est mis en
 * attente : une erreur qui ne peut pas partir est abandonnée.
 */

/** Une salve d'erreurs ne doit pas occuper les connexions à la base. */
const MAX_IN_FLIGHT = 5
const FAILURE_PAUSE_S = 60

const inFlight = new Set<Promise<void>>()
let pausedUntil = 0

/**
 * Champs d'un événement qui peuvent quitter l'instance, à tous les niveaux ; le
 * reste est écarté. Ni utilisateur, ni nom de machine, ni fil des actions :
 * celui-ci cite le libellé des boutons cliqués, donc parfois un nom. Ceux du
 * navigateur arrivent par une route anonyme : rien n'y est tenu pour acquis.
 */
const eventSchema = z.object({
  event_id: z.string().regex(/^[0-9a-f]{32}$/),
  timestamp: z.number().optional(),
  level: z.string().optional(),
  release: z.string().optional(),
  environment: z.string().optional(),
  message: z.string().optional(),
  transaction: z.string().optional(),
  request: z.object({ url: z.string().optional() }).optional(),
  exception: z
    .object({
      values: z.array(
        z.object({
          type: z.string().optional(),
          value: z.string().optional(),
          mechanism: z.object({ type: z.string(), handled: z.boolean().optional() }).optional(),
          stacktrace: z
            .object({
              frames: z.array(
                z.object({
                  filename: z.string().transform(stripQueryString).optional(),
                  function: z.string().optional(),
                  module: z.string().optional(),
                  lineno: z.number().optional(),
                  colno: z.number().optional(),
                  in_app: z.boolean().optional(),
                }),
              ),
            })
            .optional(),
        }),
      ),
    })
    .optional(),
})

/** Corps de `POST /v1/errors`. */
export interface ErrorReport {
  source: 'server' | 'browser'
  userAgent?: string
  event: z.infer<typeof eventSchema>
}

/** `null` : événement mal formé, à abandonner. */
export function buildErrorReport(source: ErrorReport['source'], event: unknown, userAgent?: string): ErrorReport | null {
  const parsed = eventSchema.safeParse(event)
  return parsed.success ? { source, userAgent, event: scrubEvent(parsed.data) } : null
}

async function send(report: ErrorReport): Promise<void> {
  try {
    const registration = await withTransaction(async (client) =>
      (await readTransmission(client, 'errors')) === 'active' ? (await readRegistrations(client))[0] : undefined,
    )
    if (!registration) return
    const result = await postError(registration.token, report)
    if (result.ok) {
      await query('UPDATE mailbox_registrations SET errors_last_sent_at = now() WHERE id = $1', [registration.id])
      return
    }
    // Propre à cette erreur : les suivantes peuvent partir.
    if (result.code === 'INVALID_PAYLOAD' || result.code === 'PAYLOAD_TOO_LARGE') return
    if (result.code === 'UNKNOWN_TOKEN' || result.code === 'INSTALLATION_BLOCKED') {
      await recordRefusal(registration.id, result.code)
      return
    }
    pausedUntil = Date.now() + (result.retryAfter || FAILURE_PAUSE_S) * 1000
    console.error('[ErrorReport] Envoi suspendu :', result.detail)
  } catch (error) {
    // Jamais relancée : cette erreur serait à son tour rapportée.
    pausedUntil = Date.now() + FAILURE_PAUSE_S * 1000
    console.error('[ErrorReport] Envoi impossible :', error instanceof Error ? error.message : error)
  }
}

/** Transmet une erreur si l'accord est donné. Ne lève jamais. */
export function relayError(source: ErrorReport['source'], event: unknown, userAgent?: string): Promise<void> {
  if (!getMailboxUrl() || Date.now() < pausedUntil || inFlight.size >= MAX_IN_FLIGHT) return Promise.resolve()
  const report = buildErrorReport(source, event, userAgent)
  if (!report) return Promise.resolve()
  const sending = send(report).finally(() => inFlight.delete(sending))
  inFlight.add(sending)
  return sending
}

/**
 * Attend les envois en cours, `timeoutMs` au plus : appelé par le SDK avant
 * l'arrêt d'un processus planté, qu'une boîte lente ne doit pas retenir.
 * Faux : délai dépassé.
 */
export async function flushErrorReports(timeoutMs = 2000): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const expired = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs)
  })
  const done = await Promise.race([Promise.all(inFlight).then(() => true), expired])
  clearTimeout(timer)
  return done
}

/** Oublie la suspension des envois (tests). */
export function resetErrorReports(): void {
  pausedUntil = 0
}

/** Destinataire des erreurs, et présence d'erreurs encore gardées 30 jours par l'équipe TimePick. */
export async function getPublicErrorTracking(): Promise<{ errorTracking: ErrorTracking; errorCopies: boolean }> {
  const { clientDsn } = readSentryEnv()
  const { transmission, copies } = await withTransaction(async (client) => {
    const { rows } = await client.query<{ copies: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM mailbox_registrations
                       WHERE errors_last_sent_at > now() - interval '30 days') AS copies`,
    )
    return { transmission: await readTransmission(client, 'errors'), copies: rows[0].copies }
  })
  const active = transmission === 'active' || transmission === 'registering'
  return { errorTracking: clientDsn ? 'operator' : active ? 'timepick' : 'off', errorCopies: copies }
}
