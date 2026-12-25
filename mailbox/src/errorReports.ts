import type { Pool } from 'pg'
import { z } from 'zod'
import { LOCKS, withTransaction } from './db'
import { HttpError, rateLimited } from './errors'
import { GlitchTipError, sendEvent } from './glitchtip'
import type { Installation } from './installations'

/**
 * Erreurs techniques d'une installation, transmises à GlitchTip sans être
 * conservées ici. Seuls les champs lus ci-dessous partent : utilisateur,
 * en-têtes, cookies, étiquettes et fil des actions reçus sont écartés.
 */

const INSTALLATION_HOURLY_CAP = 60
/** Une installation n'épuise pas la journée des autres. */
const INSTALLATION_DAILY_CAP = 200
const GLOBAL_DAILY_CAP = 1000

const truncated = (max: number) => z.string().transform((value) => value.slice(0, max))
/** Sans query string ni fragment (un lien magique y porterait son jeton). */
const address = z.string().transform((value) => value.replace(/[?#][\s\S]*$/, '').slice(0, 512))

const frameSchema = z.object({
  filename: address.optional(),
  function: truncated(256).optional(),
  module: truncated(256).optional(),
  lineno: z.number().optional(),
  colno: z.number().optional(),
  in_app: z.boolean().optional(),
})

export const errorReportSchema = z.object({
  source: z.enum(['server', 'browser']),
  userAgent: truncated(512).optional(),
  event: z.object({
    event_id: z.string().regex(/^[0-9a-f]{32}$/),
    timestamp: z.number().optional(),
    level: z.enum(['fatal', 'error', 'warning', 'info', 'debug', 'log']).optional(),
    release: truncated(64).optional(),
    environment: truncated(64).optional(),
    message: truncated(2000).optional(),
    transaction: address.optional(),
    request: z.object({ url: address.optional() }).optional(),
    exception: z
      .object({
        values: z
          .array(
            z.object({
              type: truncated(256).optional(),
              value: truncated(2000).optional(),
              mechanism: z.object({ type: truncated(64), handled: z.boolean().optional() }).optional(),
              stacktrace: z
                // Le dernier appel est le plus récent.
                .object({ frames: z.array(frameSchema).transform((frames) => frames.slice(-50)) })
                .optional(),
            }),
          )
          .max(10),
      })
      .optional(),
  }),
})

export type ErrorReport = z.infer<typeof errorReportSchema>

/** Compte l'erreur, ou la refuse. Compteur séparé : une salve d'erreurs ne bloque aucun retour. */
async function count(pool: Pool, installationId: string): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCKS.errorQuotas])
    await client.query(`DELETE FROM error_counts WHERE hour < now() - interval '2 days'`)
    const { rows } = await client.query<{ own: number; own_day: number; total: number; wait: string }>(
      `SELECT COALESCE(sum(count) FILTER (WHERE installation_id = $1 AND hour = date_trunc('hour', now())), 0)::int AS own,
              COALESCE(sum(count) FILTER (WHERE installation_id = $1), 0)::int AS own_day,
              COALESCE(sum(count), 0)::int AS total,
              extract(epoch FROM date_trunc('hour', now()) + interval '1 hour' - now()) AS wait
         FROM error_counts WHERE hour > now() - interval '24 hours'`,
      [installationId],
    )
    const { own, own_day, total, wait } = rows[0]
    if (own >= INSTALLATION_HOURLY_CAP || own_day >= INSTALLATION_DAILY_CAP) throw rateLimited("Trop d'erreurs pour cette installation", Number(wait))
    if (total >= GLOBAL_DAILY_CAP) throw rateLimited("Trop d'erreurs aujourd'hui", Number(wait))
    await client.query(
      `INSERT INTO error_counts AS c (installation_id, hour, count) VALUES ($1, date_trunc('hour', now()), 1)
       ON CONFLICT (installation_id, hour) DO UPDATE SET count = c.count + 1`,
      [installationId],
    )
  })
}

export async function reportError(
  { pool, glitchtipDsn }: { pool: Pool; glitchtipDsn: string | null },
  installation: Installation,
  { source, userAgent, event }: ErrorReport,
): Promise<void> {
  const dsn = installation.glitchtipDsn ?? glitchtipDsn
  if (!dsn) throw new HttpError(503, 'UPSTREAM_UNAVAILABLE', "Le suivi des erreurs n'est pas configuré")
  await count(pool, installation.id)
  try {
    await sendEvent(dsn, {
      ...event,
      platform: source === 'browser' ? 'javascript' : 'node',
      // GlitchTip lit le navigateur dans cet en-tête.
      request: { ...event.request, ...(userAgent && { headers: { 'User-Agent': userAgent } }) },
      tags: { installation: installation.label, source },
    } as { event_id: string })
  } catch (error) {
    if (!(error instanceof GlitchTipError)) throw error
    console.error('[mailbox] GlitchTip :', error.message)
    if (error.retryAfter !== undefined) throw rateLimited('GlitchTip limite les envois', error.retryAfter)
    throw new HttpError(503, 'UPSTREAM_UNAVAILABLE', 'GlitchTip est indisponible')
  }
}
