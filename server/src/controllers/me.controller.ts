import type { Request, Response } from 'express'
import { z, ZodError } from 'zod'
import { meService } from '../services/me.service'
import { exerciseNotFound } from '../services/exercises.service'
import { NotFoundError } from '../errors/NotFoundError'
import { ValidationError } from '../errors/ValidationError'
import { sendApiError } from '../errors/sendApiError'
import { ERROR_CODES } from '@timepick/shared'
import * as hourEntriesService from '../services/hour-entries.service'
import * as hourTypesService from '../services/hour-types.service'
import {
  patchMeProfileSchema,
  formatZodError
} from '../validators/user.validator'
import { captureServerError } from '../utils/captureServerError'

/**
 * Lister les événements du membre courant.
 * GET /api/me/events
 *
 * L'authentification (401) est déléguée au middleware `requireAuth` monté au
 * niveau du routeur — ce contrôleur NE réimplémente PAS le check de token (AC2).
 * `req.user.userId` est garanti présent par `requireAuth` (non-null assertion).
 */
export const getMyEvents = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const userId = req.user!.userId
    const events = await meService.getMyEvents(userId)
    res.json({ data: events })
  } catch (error) {
    console.error('[MeEvents] Error fetching member events:', error)
    captureServerError(res.req, error)
    res.status(500).json({ error: 'Erreur lors de la récupération des événements' })
  }
}

/**
 * Récupérer le profil complet du membre courant.
 * GET /api/me/profile
 *
 * Le GET est requis : le payload de login omet `phone`/`profession`/
 * `informations`, donc la page membre doit récupérer ces champs ici pour
 * pré-remplir le formulaire (smoke CP4). 401 délégué à `requireAuth`.
 */
export const getMyProfile = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const userId = req.user!.userId
    const profile = await meService.getMyProfile(userId)
    if (!profile) {
      res.status(404).json({ error: 'Utilisateur non trouvé', code: ERROR_CODES.USER_NOT_FOUND })
      return
    }
    res.json({ data: profile })
  } catch (error) {
    console.error('[MeProfile] Error fetching profile:', error)
    captureServerError(res.req, error)
    res.status(500).json({ error: 'Erreur lors de la récupération du profil' })
  }
}

/**
 * Mettre à jour le profil du membre courant.
 * PATCH /api/me/profile
 *
 * `patchMeProfileSchema` strip `role` et `email` (mass-assignment impossible,
 * AC6) et valide le téléphone (AC7). `userId` vient du token, jamais du body.
 * ZodError est capturée AVANT le catch générique pour renvoyer un 400 explicite.
 */
export const updateMyProfile = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const userId = req.user!.userId
    const validated = patchMeProfileSchema.parse(req.body)
    const updated = await meService.updateMyProfile(userId, validated)
    res.json({ data: updated })
  } catch (err) {
    if (err instanceof ZodError) {
      res.status(400).json({ error: formatZodError(err), code: ERROR_CODES.VALIDATION_ERROR })
      return
    }
    if (err instanceof ValidationError) {
      res.status(400).json({ error: err.message, code: err.code })
      return
    }
    if (err instanceof NotFoundError) {
      res.status(404).json({ error: err.message, code: err.code })
      return
    }
    console.error('[MeProfile] Error updating profile:', err)
    captureServerError(res.req, err)
    res.status(500).json({ error: 'Erreur lors de la mise à jour du profil' })
  }
}

/**
 * Lister les créneaux à venir réservés par le membre courant.
 * GET /api/me/slots
 *
 * Les créneaux passés et les heures vivent dans `GET /api/me/hours`. 401
 * délégué à `requireAuth`.
 */
export const getMySlots = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const result = await meService.getMySlots(req.user!.userId)
    res.json({ data: result })
  } catch (err) {
    console.error('[MeSlots] Error fetching member slots:', err)
    captureServerError(res.req, err)
    res
      .status(500)
      .json({ error: 'Erreur lors de la récupération des créneaux' })
  }
}

/**
 * Heures du membre courant sur un exercice, par type (AD-5), et leurs lignes.
 * GET /api/me/hours?exerciseId=<uuid>
 *
 * `exerciseId` absent = exercice de référence, ou depuis le début sans
 * référence ; inconnu ou mal formé → 404 `EXERCISE_NOT_FOUND`. 401 délégué à
 * `requireAuth`. Réponse `{ data: MyHours }`.
 */
export const getMyHours = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await meService.getMyHours(req.user!.userId, parseExerciseId(req.query.exerciseId))
    res.json({ data: result })
  } catch (err) {
    sendApiError(res, err, { log: 'MeHours', fallback: 'Erreur lors de la récupération des heures' })
  }
}

const exerciseIdSchema = z.uuid()

/**
 * `exerciseId` de la requête, `undefined` s'il est absent. Un identifiant mal
 * formé est traité comme inconnu (404), comme dans `GET /api/admin/hours`,
 * plutôt que de laisser PostgreSQL rejeter le cast UUID en 500.
 */
function parseExerciseId(raw: unknown): string | undefined {
  if (raw === undefined) return undefined
  const parsed = exerciseIdSchema.safeParse(raw)
  if (!parsed.success) throw exerciseNotFound()
  return parsed.data
}

/**
 * Lister les créneaux futurs libres dans les événements du membre courant.
 * GET /api/me/available-slots
 *
 * Aucun paramètre de requête (pas de curseur, pas de fenêtre). 401 délégué à
 * `requireAuth`. Réponse `{ data: MyAvailableSlot[] }` (max 10).
 */
export const getMyAvailableSlots = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const userId = req.user!.userId
    const slots = await meService.getMyAvailableSlots(userId)
    res.json({ data: slots })
  } catch (err) {
    console.error('[MeAvailableSlots] Error fetching available slots:', err)
    captureServerError(res.req, err)
    res
      .status(500)
      .json({ error: 'Erreur lors de la récupération des créneaux disponibles' })
  }
}


/**
 * Types d'heures, dans l'ordre `position, created_at` (AD-5) : champ Type du
 * formulaire de déclaration, quel que soit l'exercice affiché.
 * GET /api/me/hour-types
 */
export const getMyHourTypes = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await hourTypesService.listTypes() })
  } catch (err) {
    sendApiError(res, err, { log: 'MeHourTypes', fallback: "Erreur lors de la récupération des types d'heures" })
  }
}

/**
 * Type et durée de la dernière heure déclarée par le membre (valeurs par
 * défaut du formulaire), `null` sans déclaration.
 * GET /api/me/hour-entries/last
 */
export const getMyLastHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await hourEntriesService.getLastHourEntry(req.user!.userId) })
  } catch (err) {
    sendApiError(res, err, {
      log: 'MeHourEntries',
      fallback: 'Erreur lors de la récupération de la dernière déclaration',
    })
  }
}
