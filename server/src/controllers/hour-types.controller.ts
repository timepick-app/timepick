import type { Request, Response } from 'express'
import { z } from 'zod'
import { ERROR_CODES } from '@timepick/shared'
import * as hourTypesService from '../services/hour-types.service'
import { hourTypeInputSchema, replacementIdSchema } from '../validators/hour-types.validator'
import { formatApiError } from '../validators/config.validator'
import { HttpError } from '../errors/HttpError'

/**
 * Types d'heures (AD-1). Erreurs en forme étiquetée `{ error: { code, message } }`.
 * Un identifiant de route mal formé est traité comme inconnu (404).
 */

const hourTypeIdSchema = z.uuid()

function sendError(res: Response, error: unknown, fallbackMessage: string): void {
  if (error instanceof HttpError) {
    res.status(error.statusCode).json({ error: { code: error.code, message: error.message } })
    return
  }
  const apiError = formatApiError(error, fallbackMessage)
  if (apiError.code !== ERROR_CODES.VALIDATION_ERROR) {
    console.error('[HourTypes]', fallbackMessage, error)
  }
  res.status(apiError.code === ERROR_CODES.VALIDATION_ERROR ? 400 : 500).json({ error: apiError })
}

/** Retourne l'identifiant de la route, ou répond 404 s'il n'est pas un UUID. */
function parseHourTypeId(req: Request, res: Response): string | null {
  const parsed = hourTypeIdSchema.safeParse(req.params.id)
  if (parsed.success) return parsed.data
  sendError(res, hourTypesService.hourTypeNotFound(), "Ce type d'heures n'existe pas")
  return null
}

/** GET /api/admin/hour-types */
export const listHourTypes = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await hourTypesService.list() })
  } catch (error) {
    sendError(res, error, "Erreur lors de la récupération des types d'heures")
  }
}

/** POST /api/admin/hour-types */
export const createHourType = async (req: Request, res: Response): Promise<void> => {
  try {
    const input = hourTypeInputSchema.parse(req.body)
    res.status(201).json({ data: await hourTypesService.create(input) })
  } catch (error) {
    sendError(res, error, "Erreur lors de la création du type d'heures")
  }
}

/** PUT /api/admin/hour-types/:id */
export const updateHourType = async (req: Request, res: Response): Promise<void> => {
  const id = parseHourTypeId(req, res)
  if (!id) return
  try {
    const input = hourTypeInputSchema.parse(req.body)
    res.json({ data: await hourTypesService.update(id, input) })
  } catch (error) {
    sendError(res, error, "Erreur lors de la modification du type d'heures")
  }
}

/** PUT /api/admin/hour-types/:id/default */
export const setDefaultHourType = async (req: Request, res: Response): Promise<void> => {
  const id = parseHourTypeId(req, res)
  if (!id) return
  try {
    res.json({ data: await hourTypesService.setDefault(id) })
  } catch (error) {
    sendError(res, error, "Erreur lors de la désignation du type d'heures par défaut")
  }
}

/** GET /api/admin/hour-types/:id/usage */
export const getHourTypeUsage = async (req: Request, res: Response): Promise<void> => {
  const id = parseHourTypeId(req, res)
  if (!id) return
  try {
    res.json({ data: await hourTypesService.getUsage(id) })
  } catch (error) {
    sendError(res, error, "Erreur lors du calcul de l'utilisation du type d'heures")
  }
}

/** DELETE /api/admin/hour-types/:id?replacementId= */
export const deleteHourType = async (req: Request, res: Response): Promise<void> => {
  const id = parseHourTypeId(req, res)
  if (!id) return
  try {
    const replacementId = replacementIdSchema.parse(req.query.replacementId)
    await hourTypesService.remove(id, replacementId)
    res.status(204).send()
  } catch (error) {
    sendError(res, error, "Erreur lors de la suppression du type d'heures")
  }
}
