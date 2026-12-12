import type { Request, Response } from 'express'
import { z, ZodError } from 'zod'
import { ERROR_CODES } from '@timepick/shared'
import { HttpError } from '../errors/HttpError'
import * as hourEntriesService from '../services/hour-entries.service'
import { getAdminHoursEntry, memberNotFound } from '../services/hours.service'
import { getMyHoursEntry } from '../services/me.service'
import { hourEntryInputSchema } from '../validators/hour-entries.validator'
import { formatZodError } from '../validators/user.validator'

/**
 * Écritures d'heures déclarées (AD-6), côté membre (`/api/me/hour-entries`) et
 * côté administrateur (`/api/admin/users/:id/hour-entries`,
 * `/api/admin/hour-entries/:id`). Une seule forme de refus pour les deux :
 * `{ error, code[, details] }`, lue telle quelle par le formulaire.
 *
 * Réponses : côté membre, la ligne de `GET /api/me/hours` (sans auteur, AD-8) ;
 * côté admin, celle de `GET /api/admin/users/:id/hours` (auteur nommé).
 */

/**
 * Réponse d'un refus d'écriture d'heure (POST, PUT, DELETE) : forme
 * `{ error, code[, details] }` ; sinon 500 `failure`, journalisé sous `label`.
 */
function sendHourEntryError(res: Response, err: unknown, label: string, failure: string): void {
  if (err instanceof ZodError) {
    res.status(400).json({ error: formatZodError(err), code: ERROR_CODES.VALIDATION_ERROR })
    return
  }
  if (err instanceof hourEntriesService.HourEntryOverlapError) {
    res.status(409).json({ error: err.message, code: err.code, details: err.details })
    return
  }
  if (err instanceof HttpError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code })
    return
  }
  console.error(`[HourEntries] ${label}:`, err)
  res.status(500).json({ error: failure })
}

const SAVE_FAILURE = "Erreur lors de l'enregistrement de la déclaration"
const DELETE_FAILURE = 'Erreur lors de la suppression de la déclaration'

const uuidSchema = z.uuid()

/** `:id` d'une heure déclarée ; mal formé ⇒ 404 `HOUR_ENTRY_NOT_FOUND` (AD-6, étape 0), jamais un 500 du cast. */
function parseHourEntryId(raw: unknown, operation: 'update' | 'delete'): string {
  const parsed = uuidSchema.safeParse(raw)
  if (!parsed.success) throw hourEntriesService.hourEntryNotFound(operation)
  return parsed.data
}

/**
 * Déclarer une heure (AD-6). Réponse 201 `{ data: MyHoursItem }`, même ligne
 * que `GET /api/me/hours` (AD-8). Refus : 400 `VALIDATION_ERROR`, 404
 * `USER_NOT_FOUND` / `HOUR_TYPE_NOT_FOUND`, 422 `HOUR_ENTRY_NOT_ENDED` /
 * `HOUR_ENTRY_TOO_OLD` / `EVENT_NOT_ATTACHABLE`, 409 `HOUR_ENTRY_OVERLAP`
 * avec `details` (l'heure en conflit).
 * POST /api/me/hour-entries
 */
export const createMyHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const input = hourEntryInputSchema.parse(req.body)
    const actor = req.user!
    const item = await hourEntriesService.createHourEntry(actor, actor.userId, input, getMyHoursEntry)
    res.status(201).json({ data: item })
  } catch (err) {
    sendHourEntryError(res, err, 'Error creating hour entry', SAVE_FAILURE)
  }
}

/**
 * Modifier une heure déclarée du membre (AD-6) : mêmes refus que la création,
 * plus 404 `HOUR_ENTRY_NOT_FOUND` (inconnue, d'un autre membre, mal formée).
 * Réponse 200 `{ data: MyHoursItem }` (AD-8).
 * PUT /api/me/hour-entries/:id
 */
export const updateMyHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseHourEntryId(req.params.id, 'update')
    const input = hourEntryInputSchema.parse(req.body)
    const actor = req.user!
    res.json({ data: await hourEntriesService.updateHourEntry(actor, actor.userId, id, input, getMyHoursEntry) })
  } catch (err) {
    sendHourEntryError(res, err, 'Error updating hour entry', SAVE_FAILURE)
  }
}

/**
 * Supprimer une heure déclarée du membre (AD-6). Réponse 204 ; 404
 * `HOUR_ENTRY_NOT_FOUND` (inconnue, d'un autre membre, mal formée).
 * DELETE /api/me/hour-entries/:id
 */
export const deleteMyHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseHourEntryId(req.params.id, 'delete')
    const actor = req.user!
    await hourEntriesService.deleteHourEntry(actor, actor.userId, id)
    res.status(204).end()
  } catch (err) {
    sendHourEntryError(res, err, 'Error deleting hour entry', DELETE_FAILURE)
  }
}

/**
 * Déclarer une heure pour le membre de l'URL (FR99, FR100). Mêmes refus que
 * côté membre ; membre inconnu ou identifiant mal formé ⇒ 404
 * `USER_NOT_FOUND`. Aucun limiteur (AD-6, ressaisie de fiches papier).
 * Réponse 201 `{ data: AdminHoursItem }`.
 * POST /api/admin/users/:id/hour-entries
 */
export const createMemberHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const target = uuidSchema.safeParse(req.params.id)
    if (!target.success) throw memberNotFound()
    const input = hourEntryInputSchema.parse(req.body)
    const item = await hourEntriesService.createHourEntry(req.user!, target.data, input, getAdminHoursEntry)
    res.status(201).json({ data: item })
  } catch (err) {
    sendHourEntryError(res, err, 'Error creating hour entry (admin)', SAVE_FAILURE)
  }
}

/**
 * Modifier l'heure déclarée d'un membre (AD-6, étape 0) : le membre cible est
 * le propriétaire de la ligne ; `updated_by` = l'administrateur. Réponse 200
 * `{ data: AdminHoursItem }`.
 * PUT /api/admin/hour-entries/:id
 */
export const updateMemberHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseHourEntryId(req.params.id, 'update')
    const input = hourEntryInputSchema.parse(req.body)
    const target = await hourEntriesService.hourEntryOwner(id, 'update')
    res.json({ data: await hourEntriesService.updateHourEntry(req.user!, target, id, input, getAdminHoursEntry) })
  } catch (err) {
    sendHourEntryError(res, err, 'Error updating hour entry (admin)', SAVE_FAILURE)
  }
}

/**
 * Supprimer l'heure déclarée d'un membre (AD-6, étape 0). Réponse 204 ; 404
 * `HOUR_ENTRY_NOT_FOUND` (inconnue, mal formée).
 * DELETE /api/admin/hour-entries/:id
 */
export const deleteMemberHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseHourEntryId(req.params.id, 'delete')
    const target = await hourEntriesService.hourEntryOwner(id, 'delete')
    await hourEntriesService.deleteHourEntry(req.user!, target, id)
    res.status(204).end()
  } catch (err) {
    sendHourEntryError(res, err, 'Error deleting hour entry (admin)', DELETE_FAILURE)
  }
}
