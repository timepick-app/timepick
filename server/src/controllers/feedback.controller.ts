import type { Request, Response } from 'express'
import { z } from 'zod'
import { sendApiError } from '../errors/sendApiError'
import * as feedbackService from '../services/feedback.service'
import { feedbackInputSchema, feedbackStatusSchema } from '../validators/feedback.validator'

/**
 * Signalements : envoi par tout utilisateur connecté (`/api/me/feedback`),
 * lecture et traitement par l'admin (`/api/admin/feedback`). Forme de refus
 * unique : `{ error: { code, message } }` de `sendApiError`.
 */

const uuidSchema = z.uuid()

/** `:id` d'un signalement ; mal formé ⇒ 404 `FEEDBACK_NOT_FOUND`, jamais un 500 du cast. */
function parseFeedbackId(raw: unknown): string {
  const parsed = uuidSchema.safeParse(raw)
  if (!parsed.success) throw feedbackService.feedbackNotFound()
  return parsed.data
}

/**
 * Envoyer un signalement. Réponse 201 `{ data: { id, acknowledgementSent, forwarded } }`.
 * Refus : 400 `VALIDATION_ERROR`, 429 `RATE_LIMITED` (limiteur) ou
 * `FEEDBACK_QUOTA_EXCEEDED` (quota sur 24 h).
 * POST /api/me/feedback
 */
export const createMyFeedback = async (req: Request, res: Response): Promise<void> => {
  try {
    const input = feedbackInputSchema.parse(req.body)
    res.status(201).json({ data: await feedbackService.createFeedback(req.user!, input) })
  } catch (err) {
    sendApiError(res, err, { log: 'Feedback create', fallback: "Erreur lors de l'envoi du signalement" })
  }
}

/** GET /api/admin/feedback */
export const listFeedback = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await feedbackService.listFeedback() })
  } catch (err) {
    sendApiError(res, err, { log: 'Feedback list', fallback: 'Erreur lors du chargement des signalements' })
  }
}

/** GET /api/admin/feedback/:id — 404 `FEEDBACK_NOT_FOUND`. */
export const getFeedback = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await feedbackService.getFeedback(parseFeedbackId(req.params.id)) })
  } catch (err) {
    sendApiError(res, err, { log: 'Feedback get', fallback: 'Erreur lors du chargement du signalement' })
  }
}

/**
 * Nouvel essai de transmission vers l'équipe technique ; réponse : le détail à jour.
 * Refus : 409 `FEEDBACK_FORWARD_NOT_ALLOWED`, 429 `FEEDBACK_FORWARD_RATE_LIMITED`.
 * POST /api/admin/feedback/:id/forward
 */
export const retryFeedbackForward = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await feedbackService.retryFeedbackForward(parseFeedbackId(req.params.id)) })
  } catch (err) {
    sendApiError(res, err, { log: 'Feedback forward', fallback: 'Erreur lors de la transmission du signalement' })
  }
}

/** PATCH /api/admin/feedback/:id — corps `{ status }` ; réponse : le détail à jour. */
export const updateFeedbackStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseFeedbackId(req.params.id)
    const { status } = feedbackStatusSchema.parse(req.body)
    res.json({ data: await feedbackService.updateFeedbackStatus(id, status) })
  } catch (err) {
    sendApiError(res, err, { log: 'Feedback update', fallback: 'Erreur lors de la mise à jour du signalement' })
  }
}
