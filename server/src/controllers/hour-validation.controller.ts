import type { Request, Response } from 'express'
import { sendApiError } from '../errors/sendApiError'
import * as hourEntriesService from '../services/hour-entries.service'
import * as hourValidationService from '../services/hour-validation.service'
import { countPendingHourEntries, findHourEntry, listHourEntries } from '../services/hours.service'
import {
  hourEntriesQuerySchema,
  hourEntriesValidationSchema,
  hourEntryRejectionSchema,
  hourValidationSettingSchema,
} from '../validators/hour-validation.validator'
import { parseHourEntryId } from './hour-entries.controller'

/** Validation des heures déclarées par un administrateur. Erreurs en forme étiquetée (`sendApiError`). */

/** GET /api/admin/hour-entries — une page de déclarations, tous exercices et hors exercice. */
export const getHourEntries = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await listHourEntries(hourEntriesQuerySchema.parse(req.query)) })
  } catch (error) {
    sendApiError(res, error, { log: 'HourValidation', fallback: 'Erreur lors de la récupération des déclarations' })
  }
}

/** GET /api/admin/hour-entries/:id — une déclaration dans son état actuel ; 404 `HOUR_ENTRY_NOT_FOUND`. */
export const getHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const entry = await findHourEntry(parseHourEntryId(req.params.id, 'review'))
    if (!entry) throw hourEntriesService.hourEntryNotFound('review')
    res.json({ data: entry })
  } catch (error) {
    sendApiError(res, error, { log: 'HourValidation', fallback: 'Erreur lors de la récupération de la déclaration' })
  }
}

/** GET /api/admin/hour-entries/pending/count — compteur du menu. */
export const getPendingHourEntriesCount = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: { count: await countPendingHourEntries() } })
  } catch (error) {
    sendApiError(res, error, { log: 'HourValidation', fallback: 'Erreur lors du comptage des déclarations à valider' })
  }
}

/**
 * POST /api/admin/hour-entries/validation { entries: [{ id, revision }] } —
 * valide une ou plusieurs heures (en attente ou refusées). Répond 200 même si
 * certaines n'ont pas pu l'être : `failures` dit lesquelles et pourquoi.
 */
export const validateHourEntries = async (req: Request, res: Response): Promise<void> => {
  try {
    const { entries } = hourEntriesValidationSchema.parse(req.body)
    res.json({ data: await hourEntriesService.validateHourEntries(req.user!, entries) })
  } catch (error) {
    sendApiError(res, error, { log: 'HourValidation validate', fallback: 'Erreur lors de la validation des déclarations' })
  }
}

/**
 * POST /api/admin/hour-entries/:id/rejection { revision, reason } — refuse une
 * heure (en attente ou validée). Réponse 200 `{ data: AdminHoursEntryItem }` ; 409
 * `HOUR_ENTRY_CHANGED` si elle a changé depuis son affichage,
 * `HOUR_ENTRY_ALREADY_REVIEWED` si elle est déjà refusée.
 */
export const rejectHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseHourEntryId(req.params.id, 'review')
    const { revision, reason } = hourEntryRejectionSchema.parse(req.body)
    res.json({ data: await hourEntriesService.rejectHourEntry(req.user!, id, revision, reason) })
  } catch (error) {
    sendApiError(res, error, { log: 'HourValidation reject', fallback: 'Erreur lors du refus de la déclaration' })
  }
}

/** GET /api/admin/hours/validation — réglage et nombre de déclarations en attente (confirmation chiffrée). */
export const getHourValidationSetting = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [enabled, pendingEntries] = await Promise.all([
      hourValidationService.isValidationEnabled(),
      countPendingHourEntries(),
    ])
    res.json({ data: { enabled, pendingEntries } })
  } catch (error) {
    sendApiError(res, error, { log: 'HourValidation', fallback: 'Erreur lors de la lecture du réglage de validation' })
  }
}

/** PUT /api/admin/hours/validation { enabled } — désactiver valide toutes les heures en attente. */
export const updateHourValidationSetting = async (req: Request, res: Response): Promise<void> => {
  try {
    const { enabled } = hourValidationSettingSchema.parse(req.body)
    res.json({ data: await hourValidationService.setValidationEnabled(enabled, req.user!.userId) })
  } catch (error) {
    sendApiError(res, error, { log: 'HourValidation', fallback: "Erreur lors de l'enregistrement du réglage de validation" })
  }
}
