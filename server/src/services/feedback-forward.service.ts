import {
  FEEDBACK_FORWARDED_TYPES,
  type FeedbackForwarding,
  type FeedbackType,
  type SharingPurpose,
  type SharingTransmission,
} from '@timepick/shared'
import type { PoolClient } from '../db/pool'
import { query, withTransaction } from '../db'
import { getMailboxUrl } from '../config/mailbox'
import { sweepErasures } from './feedback-erasure.service'
import { backoffMinutes, putFeedback } from './mailbox.client'
import {
  consentTo,
  ensureRegistration,
  pauseSends,
  probeBlockedRegistration,
  readRegistrations,
  recordRefusal,
  type Registration,
} from './mailbox-registration.service'

/**
 * Transmission des retours (bug, idée) à l'équipe TimePick par la boîte aux
 * lettres. Hors du chemin de la requête : l'enregistrement et l'accusé de
 * réception ne dépendent jamais de la boîte.
 *
 * Seul le processus qui gagne la réclamation appelle la boîte (requête,
 * balayage, « Réessayer », deux conteneurs pendant un déploiement), et la boîte
 * rend le même numéro si un envoi est rejoué. La décision se prend sur le code
 * de refus, jamais sur le statut HTTP seul.
 */

/** Durée des essais automatiques, depuis la réception ou le dernier « Réessayer ». */
export const FORWARD_WINDOW = `interval '7 days'`
/** Durée au bout de laquelle l'équipe TimePick n'a plus aucune copie. */
const COPY_RETENTION = `interval '12 months'`
const SWEEP_FIRST_DELAY_MS = 30_000
const SWEEP_INTERVAL_MS = 5 * 60_000
const SWEEP_BATCH = 30
/** Contrainte de la colonne. */
const FORWARD_ERROR_MAX = 500

/** Envoi abandonné par un processus arrêté : l'appel est borné à une minute. */
const STALE_SENDING = `(f.forward_status = 'sending' AND f.forward_claimed_at < now() - interval '10 minutes')`
/** Un retour reçu avant un refus ne part jamais, même après un nouvel accord. */
const REFUSED_SINCE = `EXISTS (
  SELECT 1 FROM sharing_consents c WHERE c.purpose = 'feedback' AND NOT c.granted AND c.answered_at >= f.created_at)`

/** État de la transmission pour un choix, tel qu'affiché à l'administrateur. */
export async function readTransmission(client: PoolClient, purpose: SharingPurpose): Promise<SharingTransmission> {
  if (!getMailboxUrl()) return 'off'
  const { rows } = await client.query<{ granted: boolean; closed: boolean }>(
    `SELECT ${consentTo(purpose)} AS granted,
            EXISTS (SELECT 1 FROM mailbox_registrations WHERE label IS NULL AND last_refusal = 'REGISTRATION_CLOSED') AS closed`,
  )
  if (!rows[0].granted) return 'off'
  const [current] = await readRegistrations(client)
  if (current) return current.blocked ? 'blocked' : 'active'
  return rows[0].closed ? 'closed' : 'registering'
}

/** Un problème ou une idée reçu maintenant partirait-il ? Inscription en attente comprise. */
export async function isForwardingActive(client: PoolClient): Promise<boolean> {
  const transmission = await readTransmission(client, 'feedback')
  return transmission === 'active' || transmission === 'registering'
}

export const isForwardedType = (type: FeedbackType): boolean => FEEDBACK_FORWARDED_TYPES.includes(type)

/** Ce que les membres doivent lire : transmission active, arrêtée après des envois, ou jamais active. */
export async function getPublicForwarding(): Promise<FeedbackForwarding> {
  return withTransaction(async (client) => {
    if (await isForwardingActive(client)) return 'active'
    const { rows } = await client.query<{ copies: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM feedback
          WHERE forward_status = 'sent' AND forward_label IS NOT NULL AND updated_at > now() - ${COPY_RETENTION}) AS copies`,
    )
    return rows[0].copies ? 'stopped' : 'off'
  })
}

/**
 * Retours reçus avant un refus et pas encore transmis : `disabled`, et demande
 * d'effacement pour ceux dont un envoi a été tenté (une réponse perdue a pu
 * laisser une copie). Un envoi en cours se termine ; s'il échoue, il est repris ici.
 */
export async function disableWithdrawn(client: PoolClient): Promise<void> {
  await client.query(
    `WITH target AS (
       SELECT f.id, f.forward_label FROM feedback f
        WHERE (f.forward_status IN ('pending', 'failed') OR ${STALE_SENDING}) AND ${REFUSED_SINCE}
        FOR UPDATE
     ), erasure AS (
       INSERT INTO feedback_erasures (feedback_id, label)
       SELECT id, forward_label FROM target WHERE forward_label IS NOT NULL
       ON CONFLICT DO NOTHING
     )
     UPDATE feedback SET forward_status = 'disabled', forward_label = NULL, forward_next_at = NULL, forward_until = NULL
       FROM target WHERE feedback.id = target.id`,
  )
}

interface ClaimedRow {
  id: string
  type: FeedbackType
  message: string
  context: Record<string, unknown>
  created_at: Date
  forward_attempts: number
  /** Étiquette d'un envoi précédent. */
  forward_label: string | null
}

/** Corps de `PUT /v1/feedback/:id`. Aucune donnée d'identité : ni nom, ni e-mail, ni identifiant d'utilisateur. */
export const buildMailboxPayload = (row: Pick<ClaimedRow, 'type' | 'message' | 'context' | 'created_at'>) => ({
  type: row.type,
  message: row.message,
  receivedAt: row.created_at.toISOString(),
  context: row.context,
})

/** Réserve l'envoi et pose l'étiquette AVANT l'appel : dès cet instant, une copie peut exister. */
async function claimForward(id: string, registration: Registration): Promise<ClaimedRow | null> {
  return withTransaction(async (client) => {
    const { rows } = await client.query<ClaimedRow>(
      `SELECT f.id, f.type, f.message, f.context, f.created_at, f.forward_attempts, f.forward_label
         FROM feedback f
        WHERE f.id = $1 AND f.forward_until > now()
          AND ((f.forward_status = 'pending' AND f.forward_next_at <= now()) OR ${STALE_SENDING})
          AND ${consentTo('feedback')} AND NOT ${REFUSED_SINCE}
        FOR UPDATE`,
      [id],
    )
    const row = rows[0]
    if (!row) return null
    if (row.forward_label !== null && row.forward_label !== registration.label) {
      await client.query('INSERT INTO feedback_erasures (feedback_id, label) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        id,
        row.forward_label,
      ])
    }
    await client.query(
      `UPDATE feedback SET forward_status = 'sending', forward_claimed_at = now(), forward_label = $2, forward_error = NULL
        WHERE id = $1`,
      [id, registration.label],
    )
    return row
  })
}

/**
 * `idle` : rien à envoyer, ou envoyé par un autre processus. `stopped` : les
 * autres envois n'aboutiraient pas non plus (boîte en panne,
 * installation refusée). `paused` : la boîte demande d'attendre.
 */
type ForwardOutcome = 'sent' | 'retry' | 'failed' | 'idle' | 'stopped' | 'paused'

/** Réclame puis transmet un retour. Un échec est écrit en base et journalisé ; seule une base injoignable fait lever. */
export async function forwardFeedback(id: string): Promise<ForwardOutcome> {
  if (!getMailboxUrl()) return 'idle'
  const [registration] = await withTransaction(readRegistrations)
  if (!registration || registration.blocked) return 'stopped'
  if (registration.pausedFor > 0) return 'paused'
  const row = await claimForward(id, registration)
  if (!row) return 'idle'

  const result = await putFeedback(registration.token, row.id, buildMailboxPayload(row))
  if (result.ok) {
    await query(
      `UPDATE feedback SET forward_status = 'sent', forward_number = $2, forward_next_at = NULL, forward_until = NULL
        WHERE id = $1 AND forward_status = 'sending'`,
      [row.id, result.data],
    )
    return 'sent'
  }

  const { code } = result
  /** Essai suivant, en secondes ; `null` : échec définitif. */
  let waitSeconds: number | null
  let attempts = row.forward_attempts
  let label: string | null = registration.label
  let outcome: ForwardOutcome
  switch (code) {
    case 'IN_PROGRESS':
      waitSeconds = result.retryAfter
      outcome = 'retry'
      break
    case 'RATE_LIMITED':
      await pauseSends(registration.id, result.retryAfter)
      waitSeconds = result.retryAfter
      outcome = 'paused'
      break
    case 'UNKNOWN_TOKEN':
    case 'INSTALLATION_BLOCKED':
      await recordRefusal(registration.id, code)
      waitSeconds = 0
      // Refusé avant tout dépôt : cet essai n'a créé aucune copie, seul un précédent a pu le faire.
      label = row.forward_label
      outcome = 'stopped'
      break
    case 'UNREACHABLE':
    case 'UPSTREAM_UNAVAILABLE':
    case 'INTERNAL_ERROR':
      attempts += 1
      waitSeconds = backoffMinutes(attempts) * 60
      outcome = code === 'INTERNAL_ERROR' ? 'retry' : 'stopped'
      break
    default:
      attempts += 1
      waitSeconds = null
      outcome = 'failed'
  }
  console.error('[FeedbackForward] Transmission non aboutie :', { feedbackId: row.id, error: result.detail })
  await query(
    `UPDATE feedback
        SET forward_status = CASE WHEN $2::int IS NULL THEN 'failed' ELSE 'pending' END,
            forward_next_at = now() + $2::int * interval '1 second',
            forward_attempts = $3, forward_label = $4, forward_error = left($5, ${FORWARD_ERROR_MAX})
      WHERE id = $1 AND forward_status = 'sending'`,
    [row.id, waitSeconds, attempts, label, result.detail],
  )
  // Accord retiré pendant l'appel : le retour ne repart pas.
  await withTransaction(disableWithdrawn)
  return outcome
}

/** Fin des essais automatiques, quelle que soit la cause de l'attente : « Réessayer » reste possible. */
async function abandonExpired(): Promise<void> {
  await query(
    `UPDATE feedback f
        SET forward_status = 'failed', forward_error = COALESCE(f.forward_error, 'Aucun envoi possible pendant 7 jours')
      WHERE f.forward_until <= now() AND (f.forward_status = 'pending' OR ${STALE_SENDING})`,
  )
}

/**
 * Un passage complet : inscription, effacements, envois. S'arrête dès que la
 * boîte est injoignable, pour ne pas attendre une minute par retour. Chaque
 * étape réserve son travail en base : deux passages simultanés sont sans risque.
 */
export async function sweepMailbox(): Promise<void> {
  await withTransaction(disableWithdrawn)
  await abandonExpired()
  if (!getMailboxUrl()) return
  if (!(await ensureRegistration())) return
  if (!(await probeBlockedRegistration())) return
  if (!(await sweepErasures())) return
  const due = await query<{ id: string }>(
    `SELECT f.id FROM feedback f
      WHERE (f.forward_status = 'pending' AND f.forward_next_at <= now()) OR ${STALE_SENDING}
      ORDER BY f.forward_next_at LIMIT ${SWEEP_BATCH}`,
  )
  for (const { id } of due.rows) {
    const outcome = await forwardFeedback(id)
    if (outcome === 'stopped' || outcome === 'paused') return
  }
}

/**
 * Lance un travail sans l'attendre. Les refus de la boîte sont déjà écrits en
 * base ; ce filet couvre une base injoignable, car un rejet non géré termine
 * le processus.
 */
export function inBackground(work: Promise<unknown>): void {
  work.catch((error: unknown) => {
    console.error('[FeedbackForward] Travail interrompu :', error instanceof Error ? error.message : error)
  })
}

/**
 * Balayage périodique, démarré après `app.listen` dans tous les cas : l'accord
 * peut arriver à tout moment. Minuteries `unref` ; jamais deux balayages
 * périodiques en même temps dans un processus.
 */
export function startMailboxSweep(): void {
  let running = false
  const sweep = () => {
    if (running) return
    running = true
    inBackground(
      sweepMailbox().finally(() => {
        running = false
      }),
    )
  }
  setTimeout(() => {
    sweep()
    setInterval(sweep, SWEEP_INTERVAL_MS).unref()
  }, SWEEP_FIRST_DELAY_MS).unref()
}
