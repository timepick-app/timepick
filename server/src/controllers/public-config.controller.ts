import type { Request, Response } from 'express'
import { readSentryEnv } from '../config/sentry'
import { getFeedbackForwarding } from '../services/feedback-forward.service'

/**
 * GET /api/public/config — configuration d'exécution destinée au navigateur,
 * anonyme. Liste blanche explicite (jamais de spread d'env) : le DSN client du
 * suivi d'erreurs (`null` s'il n'est pas configuré) et l'activation du
 * transfert des retours vers l'équipe technique, que la page de
 * confidentialité publique doit pouvoir annoncer.
 */
export const getPublicConfigHandler = (_req: Request, res: Response): void => {
  const { clientDsn } = readSentryEnv()
  res.json({ data: { sentryDsn: clientDsn ?? null, feedbackForwarding: getFeedbackForwarding() !== null } })
}
