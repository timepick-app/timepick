import { query, withTransaction } from '../db'
import { deleteFeedback, backoffMinutes } from './mailbox.client'
import { readRegistrations, recordRefusal } from './mailbox-registration.service'

/**
 * Effacement des copies transmises. Les demandes sont inscrites par le
 * déclencheur de `feedback` (retour supprimé), par le retrait de l'accord et
 * par le renvoi sous une autre étiquette. Elles continuent après un retrait de
 * l'accord, et sans limite de durée.
 */

const SWEEP_BATCH = 50

/**
 * Une demande ne vaut qu'avec le laissez-passer de sa propre étiquette : avec
 * un autre, la boîte répondrait « effacé » sans rien effacer. Laissez-passer
 * inconnu, ou illisible depuis 24 h ⇒ demande bloquée, affichée dans les Paramètres.
 */
async function markUnerasable(): Promise<void> {
  await query(
    `UPDATE feedback_erasures e SET blocked_reason = s.reason
       FROM (SELECT p.feedback_id, p.label,
                    CASE WHEN r.id IS NULL OR r.last_refusal = 'UNKNOWN_TOKEN' THEN 'UNKNOWN_TOKEN'
                         WHEN r.unreadable_since <= now() - interval '24 hours' THEN 'TOKEN_UNREADABLE'
                    END AS reason
               FROM feedback_erasures p
               LEFT JOIN mailbox_registrations r ON r.label = p.label) s
      WHERE e.feedback_id = s.feedback_id AND e.label = s.label AND e.blocked_reason IS DISTINCT FROM s.reason`,
  )
}

/** Un passage sur les demandes à échéance. Faux : boîte injoignable. */
export async function sweepErasures(): Promise<boolean> {
  await markUnerasable()
  const registrations = new Map((await withTransaction(readRegistrations)).map((r) => [r.label, r]))
  const due = await query<{ feedback_id: string; label: string }>(
    `SELECT feedback_id, label FROM feedback_erasures
      WHERE blocked_reason IS NULL AND next_attempt_at <= now() AND label = ANY($1::text[])
        AND (claimed_at IS NULL OR claimed_at < now() - interval '10 minutes')
      ORDER BY next_attempt_at LIMIT $2`,
    [[...registrations.keys()], SWEEP_BATCH],
  )
  for (const { feedback_id, label } of due.rows) {
    const registration = registrations.get(label)!
    const claimed = await query<{ attempts: number }>(
      `UPDATE feedback_erasures SET claimed_at = now()
        WHERE feedback_id = $1 AND label = $2 AND next_attempt_at <= now()
          AND (claimed_at IS NULL OR claimed_at < now() - interval '10 minutes')
        RETURNING attempts`,
      [feedback_id, label],
    )
    if (claimed.rows.length === 0) continue

    const result = await deleteFeedback(registration.token, feedback_id)
    if (result.ok) {
      await query('DELETE FROM feedback_erasures WHERE feedback_id = $1 AND label = $2', [feedback_id, label])
      continue
    }
    const waiting = result.code === 'IN_PROGRESS' || result.code === 'RATE_LIMITED'
    if (!waiting) console.error('[Mailbox] Effacement refusé :', { feedbackId: feedback_id, error: result.detail })
    const retryable = result.code === 'UNREACHABLE' || result.code === 'UPSTREAM_UNAVAILABLE' || result.code === 'INTERNAL_ERROR'
    const attempts = waiting ? claimed.rows[0].attempts : claimed.rows[0].attempts + 1
    const waitSeconds = waiting ? result.retryAfter : retryable ? backoffMinutes(attempts, 24 * 60) * 60 : 24 * 3600
    await query(
      `UPDATE feedback_erasures
          SET claimed_at = NULL, attempts = $3, next_attempt_at = now() + $4 * interval '1 second'
        WHERE feedback_id = $1 AND label = $2`,
      [feedback_id, label, attempts, waitSeconds],
    )
    if (result.code === 'UNKNOWN_TOKEN') {
      await recordRefusal(registration.id, 'UNKNOWN_TOKEN')
      await markUnerasable()
      registrations.delete(label)
      return sweepErasures()
    }
    if (result.code === 'RATE_LIMITED') {
      await query(
        `UPDATE feedback_erasures SET next_attempt_at = GREATEST(next_attempt_at, now() + $1 * interval '1 second')
          WHERE blocked_reason IS NULL`,
        [result.retryAfter],
      )
      return true
    }
    if (result.code === 'UNREACHABLE') return false
  }
  return true
}

/**
 * Références transmises à l'équipe TimePick, qui efface ces copies à la main :
 * la demande n'a plus d'objet. Une demande encore exécutable n'est jamais retirée.
 */
export async function dismissUnerasable(feedbackIds: string[]): Promise<void> {
  await query('DELETE FROM feedback_erasures WHERE blocked_reason IS NOT NULL AND feedback_id = ANY($1::uuid[])', [
    feedbackIds,
  ])
}

/** Retours dont la copie ne peut pas être effacée automatiquement (références à transmettre à l'équipe TimePick). */
export async function listUnerasableFeedbackIds(): Promise<string[]> {
  const { rows } = await query<{ feedback_id: string }>(
    `SELECT feedback_id FROM feedback_erasures WHERE blocked_reason IS NOT NULL
      GROUP BY feedback_id ORDER BY min(created_at), feedback_id`,
  )
  return rows.map((row) => row.feedback_id)
}
