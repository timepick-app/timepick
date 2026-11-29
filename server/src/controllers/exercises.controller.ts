import type { Request, Response } from 'express'
import { z } from 'zod'
import { ERROR_CODES } from '@timepick/shared'
import * as exercisesService from '../services/exercises.service'
import { exerciseInputSchema } from '../validators/exercises.validator'
import { formatApiError } from '../validators/config.validator'
import { HttpError } from '../errors/HttpError'

/**
 * Exercices (heures & présences). Erreurs en forme étiquetée
 * `{ error: { code, message } }`.
 *
 * Un identifiant mal formé est traité comme inconnu (404) plutôt que de laisser
 * PostgreSQL rejeter le cast UUID en 500.
 */

const exerciseIdSchema = z.uuid()

function sendError(res: Response, error: unknown, fallbackMessage: string): void {
  if (error instanceof HttpError) {
    res.status(error.statusCode).json({ error: { code: error.code, message: error.message } })
    return
  }
  const apiError = formatApiError(error, fallbackMessage)
  if (apiError.code !== ERROR_CODES.VALIDATION_ERROR) {
    console.error('[Exercises]', fallbackMessage, error)
  }
  res.status(apiError.code === ERROR_CODES.VALIDATION_ERROR ? 400 : 500).json({ error: apiError })
}

/** Retourne l'identifiant de la route, ou répond 404 s'il n'est pas un UUID. */
function parseExerciseId(req: Request, res: Response): string | null {
  const parsed = exerciseIdSchema.safeParse(req.params.id)
  if (parsed.success) return parsed.data
  sendError(res, exercisesService.exerciseNotFound(), "Cet exercice n'existe pas")
  return null
}

/** GET /api/admin/exercises et GET /api/me/exercises — même liste. */
export const listExercises = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await exercisesService.list() })
  } catch (error) {
    sendError(res, error, 'Erreur lors de la récupération des exercices')
  }
}

/** POST /api/admin/exercises */
export const createExercise = async (req: Request, res: Response): Promise<void> => {
  try {
    const input = exerciseInputSchema.parse(req.body)
    res.status(201).json({ data: await exercisesService.create(input) })
  } catch (error) {
    sendError(res, error, "Erreur lors de la création de l'exercice")
  }
}

/** PUT /api/admin/exercises/:id */
export const updateExercise = async (req: Request, res: Response): Promise<void> => {
  const id = parseExerciseId(req, res)
  if (!id) return
  try {
    const input = exerciseInputSchema.parse(req.body)
    res.json({ data: await exercisesService.update(id, input) })
  } catch (error) {
    sendError(res, error, "Erreur lors de la modification de l'exercice")
  }
}

/** DELETE /api/admin/exercises/:id */
export const deleteExercise = async (req: Request, res: Response): Promise<void> => {
  const id = parseExerciseId(req, res)
  if (!id) return
  try {
    await exercisesService.remove(id)
    res.status(204).send()
  } catch (error) {
    sendError(res, error, "Erreur lors de la suppression de l'exercice")
  }
}

/** PUT /api/admin/exercises/:id/reference */
export const setReferenceExercise = async (req: Request, res: Response): Promise<void> => {
  const id = parseExerciseId(req, res)
  if (!id) return
  try {
    res.json({ data: await exercisesService.setReference(id) })
  } catch (error) {
    sendError(res, error, "Erreur lors de la désignation de l'exercice de référence")
  }
}
