import type { Request } from 'express'
import * as Sentry from '@sentry/node'
import { hashUserId } from '../config/sentry'

/**
 * Remonte une erreur 5xx au suivi d'erreurs. No-op tant que le SDK n'est pas
 * initialisé. L'utilisateur n'est identifié que par un HMAC salé par instance,
 * et seulement auprès du suivi propre à l'exploitant ; la route est le motif
 * Express (`/slots/:id`), jamais l'URL réelle ; `beforeSend` retire le reste
 * (query string, e-mails).
 */
export function captureServerError(req: Request | undefined, error: unknown): void {
  if (!Sentry.isEnabled()) return
  Sentry.withScope((scope) => {
    const userId = req?.user?.userId
    if (userId) scope.setUser({ id: hashUserId(userId) })
    if (req?.route?.path) scope.setTransactionName(`${req.method} ${req.baseUrl}${String(req.route.path)}`)
    Sentry.captureException(error)
  })
}
