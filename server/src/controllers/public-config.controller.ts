import type { Request, Response } from 'express'
import { readSentryEnv } from '../config/sentry'

/**
 * GET /api/public/config — configuration d'exécution destinée au navigateur,
 * anonyme. Liste blanche explicite (jamais de spread d'env) : aujourd'hui le
 * seul champ est le DSN client du suivi d'erreurs, `null` s'il n'est pas configuré.
 */
export const getPublicConfigHandler = (_req: Request, res: Response): void => {
  const { clientDsn } = readSentryEnv()
  res.json({ data: { sentryDsn: clientDsn ?? null } })
}
