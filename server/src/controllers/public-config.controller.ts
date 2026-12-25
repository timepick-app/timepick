import type { Request, Response } from 'express'
import { readSentryEnv, RELAY_DSN } from '../config/sentry'
import { sendApiError } from '../errors/sendApiError'
import { getPublicErrorTracking } from '../services/error-report.service'
import { getPublicForwarding } from '../services/feedback-forward.service'

/**
 * GET /api/public/config — configuration d'exécution destinée au navigateur,
 * anonyme. Liste blanche explicite (jamais de spread d'env) : le DSN client du
 * suivi d'erreurs (`null` : navigateur sans suivi ; fictif si les erreurs vont à
 * l'équipe TimePick), le destinataire des erreurs, la présence d'erreurs encore
 * gardées par l'équipe TimePick et l'état de la transmission des retours, que la fenêtre de retour et la page de confidentialité annoncent.
 */
export const getPublicConfigHandler = async (_req: Request, res: Response): Promise<void> => {
  try {
    const { errorTracking, errorCopies } = await getPublicErrorTracking()
    const sentryDsn = errorTracking === 'timepick' ? RELAY_DSN : (readSentryEnv().clientDsn ?? null)
    res.json({ data: { sentryDsn, errorTracking, errorCopies, feedbackForwarding: await getPublicForwarding() } })
  } catch (err) {
    sendApiError(res, err, { log: 'Public config', fallback: 'Erreur lors du chargement de la configuration' })
  }
}
