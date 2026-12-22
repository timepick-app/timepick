import {
  ERROR_CODES,
  FEEDBACK_TYPE_LABELS,
  type FeedbackForwardStatus,
  type FeedbackStatus,
  type FeedbackType,
} from '@timepick/shared'
import { query, withTransaction } from '../db'
import { HttpError } from '../errors/HttpError'
import { NotFoundError } from '../errors/NotFoundError'
import { sendFeedbackAcknowledgementEmail } from './email.service'
import { forwardFeedback, forwardFeedbackInBackground, getFeedbackForwarding, isForwardedType } from './feedback-forward.service'
import type { ParsedFeedbackInput } from '../validators/feedback.validator'

/** Quota de signalements par utilisateur, sur 24 h glissantes. */
const FEEDBACK_DAILY_QUOTA = 20

/** Longueur de l'extrait renvoyé par la liste de l'admin. */
const EXCERPT_LENGTH = 200

export const feedbackNotFound = () =>
  new NotFoundError(
    "Ce signalement n'existe plus : son auteur a peut-être été supprimé entre-temps. Rechargez la page pour voir la liste à jour.",
    ERROR_CODES.FEEDBACK_NOT_FOUND,
  )

/** Ligne de la liste, en snake_case : `snakeToCamelMiddleware` la convertit à la réponse. */
interface FeedbackListRow {
  id: string
  type: FeedbackType
  status: FeedbackStatus
  excerpt: string
  author_first_name: string
  author_last_name: string | null
  created_at: Date
}

/** Détail, en snake_case : `snakeToCamelMiddleware` le convertit à la réponse. */
interface FeedbackDetailRow {
  id: string
  type: FeedbackType
  status: FeedbackStatus
  message: string
  context: Record<string, unknown>
  forward_status: FeedbackForwardStatus
  github_issue_number: number | null
  closed_at: Date | null
  created_at: Date
  updated_at: Date
  author: { id: string; email: string; first_name: string; last_name: string | null }
}

/**
 * Enregistre un signalement, puis envoie l'accusé de réception à son auteur.
 *
 * Le quota est compté sous verrou de la ligne `users` de l'auteur : deux
 * envois simultanés du même utilisateur passent l'un après l'autre, le second
 * voit le premier. L'e-mail part après le COMMIT ; son échec ne défait pas
 * l'enregistrement, il est seulement rapporté (`acknowledgementSent`), pour
 * que la confirmation affichée n'annonce pas un e-mail qui n'est pas parti.
 *
 * Bug et idée, transfert configuré : `pending`, puis transmission lancée
 * sans l'attendre (`forwarded: true`). Sinon `disabled`, pour toujours : un
 * retour reçu transfert éteint n'est jamais rattrapé, son auteur a lu qu'il
 * restait dans l'organisation.
 */
export async function createFeedback(
  actor: { userId: string; role: string },
  input: ParsedFeedbackInput,
): Promise<{ id: string; acknowledgementSent: boolean; forwarded: boolean }> {
  const forwarded = isForwardedType(input.type)
  const { id, email, firstName } = await withTransaction(async (client) => {
    const author = await client.query<{ email: string; first_name: string }>(
      'SELECT email, first_name FROM users WHERE id = $1 FOR UPDATE',
      [actor.userId],
    )
    const recent = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM feedback
        WHERE user_id = $1 AND created_at > now() - interval '24 hours'`,
      [actor.userId],
    )
    if (recent.rows[0].count >= FEEDBACK_DAILY_QUOTA) {
      throw new HttpError(
        429,
        "Vous avez envoyé beaucoup de messages ces dernières 24 heures. Votre message est toujours à l'écran : réessayez demain, ou adressez-vous directement à l'équipe de votre organisation.",
        ERROR_CODES.FEEDBACK_QUOTA_EXCEEDED,
      )
    }
    // Le rôle vient de la session (relu en base par requireAuth), jamais du corps.
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO feedback (user_id, type, message, context, forward_status)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [actor.userId, input.type, input.message, { ...input.context, role: actor.role }, forwarded ? 'pending' : 'disabled'],
    )
    return { id: inserted.rows[0].id, email: author.rows[0].email, firstName: author.rows[0].first_name }
  })

  let acknowledgementSent = false
  let failure: unknown
  try {
    acknowledgementSent = await sendFeedbackAcknowledgementEmail({
      userEmail: email,
      userFirstName: firstName,
      typeLabel: FEEDBACK_TYPE_LABELS[input.type],
      message: input.message,
      forwarded,
    })
  } catch (error) {
    // Transport introuvable (base indisponible…) : même issue qu'un envoi refusé.
    failure = error
  }
  if (!acknowledgementSent) {
    console.error('[Feedback] Accusé de réception non envoyé :', {
      feedbackId: id,
      ...(failure !== undefined && { error: failure instanceof Error ? failure.message : failure }),
    })
  }
  if (forwarded) forwardFeedbackInBackground(id)
  return { id, acknowledgementSent, forwarded }
}

/**
 * « Réessayer » de l'admin : transmet tout de suite un retour en attente ou en
 * échec, sans délai croissant ni plafond de tentatives, mais sous la même
 * réclamation et le même plafond horaire. Renvoie le détail à jour ; déjà en
 * cours ailleurs ⇒ détail en `sending`.
 */
export async function retryFeedbackForward(id: string): Promise<FeedbackDetailRow> {
  const current = await getFeedback(id)
  if (!getFeedbackForwarding() || !['pending', 'failed', 'sending'].includes(current.forward_status)) {
    throw new HttpError(
      409,
      current.forward_status === 'sent'
        ? 'Ce retour a déjà été transmis.'
        : "Ce retour n'est pas transmissible : le transfert vers l'équipe technique n'est pas configuré, ou le retour est resté dans votre organisation.",
      ERROR_CODES.FEEDBACK_FORWARD_NOT_ALLOWED,
    )
  }
  if ((await forwardFeedback(id)) === 'capped') {
    throw new HttpError(
      429,
      'Beaucoup de retours ont été transmis cette dernière heure. Celui-ci est conservé : réessayez plus tard.',
      ERROR_CODES.FEEDBACK_FORWARD_RATE_LIMITED,
    )
  }
  return getFeedback(id)
}

/** Liste de l'admin, la plus récente d'abord ; extrait du message coupé par le serveur. */
export async function listFeedback(): Promise<FeedbackListRow[]> {
  const result = await query<FeedbackListRow>(
    `SELECT f.id, f.type, f.status, left(f.message, $1) AS excerpt,
            u.first_name AS author_first_name, u.last_name AS author_last_name, f.created_at
       FROM feedback f
       JOIN users u ON u.id = f.user_id
      ORDER BY f.created_at DESC`,
    [EXCERPT_LENGTH],
  )
  return result.rows
}

/** Détail d'un signalement ; inconnu ⇒ 404 `FEEDBACK_NOT_FOUND`. */
export async function getFeedback(id: string): Promise<FeedbackDetailRow> {
  const result = await query<FeedbackDetailRow>(
    `SELECT f.id, f.type, f.status, f.message, f.context, f.forward_status, f.github_issue_number, f.closed_at,
            f.created_at, f.updated_at,
            json_build_object('id', u.id, 'email', u.email, 'first_name', u.first_name, 'last_name', u.last_name) AS author
       FROM feedback f
       JOIN users u ON u.id = f.user_id
      WHERE f.id = $1`,
    [id],
  )
  if (result.rows.length === 0) throw feedbackNotFound()
  return result.rows[0]
}

/**
 * Change le statut de traitement. `closed_at` suit le statut : posé au passage
 * à `closed`, conservé si le signalement l'était déjà, effacé à la réouverture.
 */
export async function updateFeedbackStatus(id: string, status: FeedbackStatus): Promise<FeedbackDetailRow> {
  const result = await query(
    `UPDATE feedback
        SET status = $2::varchar,
            closed_at = CASE WHEN $2::varchar = 'closed' THEN COALESCE(closed_at, now()) ELSE NULL END
      WHERE id = $1`,
    [id, status],
  )
  if (result.rowCount === 0) throw feedbackNotFound()
  return getFeedback(id)
}
