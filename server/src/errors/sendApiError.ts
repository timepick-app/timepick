import type { Response } from 'express'
import { ZodError } from 'zod'
import { ERROR_CODES } from '@timepick/shared'
import { HttpError } from './HttpError'
import { formatZodError } from '../validators/zod-utils'
import { captureServerError } from '../utils/captureServerError'

interface SendApiErrorOptions {
  /** Préfixe de journal, sans crochets : domaine, éventuellement suivi de l'opération (`Hours`, `HourEntries update (admin)`…). */
  log: string
  /** Message renvoyé (et journalisé) pour une erreur inattendue. */
  fallback: string
}

/**
 * Émetteur unique de la forme étiquetée `{ error: { code, message[, details] } }`.
 *
 * - `ZodError` ⇒ 400 `VALIDATION_ERROR`, message `formatZodError` ;
 * - `HttpError` ⇒ son statut, son code, son message, et `details` s'il en porte ;
 * - le reste ⇒ 500 `INTERNAL_ERROR` + `fallback`. L'erreur d'origine est
 *   journalisée et remontée au suivi d'erreurs (si actif), jamais renvoyée.
 */
export function sendApiError(res: Response, error: unknown, { log, fallback }: SendApiErrorOptions): void {
  if (error instanceof ZodError) {
    res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: formatZodError(error) } })
    return
  }
  if (error instanceof HttpError) {
    const body = error.details === undefined
      ? { code: error.code, message: error.message }
      : { code: error.code, message: error.message, details: error.details }
    res.status(error.statusCode).json({ error: body })
    return
  }
  console.error(`[${log}]`, fallback, error)
  captureServerError(res.req, error)
  res.status(500).json({ error: { code: ERROR_CODES.INTERNAL_ERROR, message: fallback } })
}
