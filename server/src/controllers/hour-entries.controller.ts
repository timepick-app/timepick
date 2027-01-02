import type { Request, Response } from 'express'
import { z } from 'zod'
import { sendApiError } from '../errors/sendApiError'
import * as hourEntriesService from '../services/hour-entries.service'
import { getAdminHoursEntry, memberNotFound } from '../services/hours.service'
import { getMyHoursEntry } from '../services/me.service'
import { hourEntryDeletionQuerySchema, hourEntryInputSchema, hourEntryUpdateSchema } from '../validators/hour-entries.validator'

/**
 * Écritures d'heures déclarées (AD-6), côté membre (`/api/me/hour-entries`) et
 * côté administrateur (`/api/admin/users/:id/hour-entries`,
 * `/api/admin/hour-entries/:id`). Une seule forme de refus pour les deux :
 * la forme étiquetée `{ error: { code, message[, details] } }` de `sendApiError`,
 * `details` portant l'heure en conflit d'un `HOUR_ENTRY_OVERLAP`.
 *
 * Réponses : côté membre, la ligne de `GET /api/me/hours` (sans auteur, AD-8) ;
 * côté admin, celle de `GET /api/admin/users/:id/hours` (auteur nommé). Elles
 * portent le statut obtenu, décidé par le service, jamais accepté du client.
 */

const SAVE_FAILURE = "Erreur lors de l'enregistrement de la déclaration"
const DELETE_FAILURE = 'Erreur lors de la suppression de la déclaration'

const uuidSchema = z.uuid()

/** `:id` d'une heure déclarée ; mal formé ⇒ 404 `HOUR_ENTRY_NOT_FOUND` (AD-6, étape 0), jamais un 500 du cast. */
export function parseHourEntryId(raw: unknown, operation: hourEntriesService.HourEntryOperation): string {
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
    sendApiError(res, err, { log: 'HourEntries create', fallback: SAVE_FAILURE })
  }
}

/**
 * Modifier une heure déclarée du membre (AD-6) : mêmes refus que la création,
 * plus 404 `HOUR_ENTRY_NOT_FOUND` (inconnue, d'un autre membre, mal formée).
 * Réponse 200 `{ data: MyHoursItem }` (AD-8) ; 409 `HOUR_ENTRY_CHANGED` si elle
 * a changé depuis son affichage.
 * PUT /api/me/hour-entries/:id
 */
export const updateMyHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseHourEntryId(req.params.id, 'update')
    const { revision, ...input } = hourEntryUpdateSchema.parse(req.body)
    const actor = req.user!
    res.json({ data: await hourEntriesService.updateHourEntry(actor, actor.userId, id, input, getMyHoursEntry, revision) })
  } catch (err) {
    sendApiError(res, err, { log: 'HourEntries update', fallback: SAVE_FAILURE })
  }
}

/**
 * Supprimer une heure déclarée du membre (AD-6). Réponse 204 ; 404
 * `HOUR_ENTRY_NOT_FOUND` (inconnue, d'un autre membre, mal formée) ; 409
 * `HOUR_ENTRY_CHANGED` si elle a changé depuis son affichage.
 * DELETE /api/me/hour-entries/:id?revision=
 */
export const deleteMyHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseHourEntryId(req.params.id, 'delete')
    const actor = req.user!
    const { revision } = hourEntryDeletionQuerySchema.parse(req.query)
    await hourEntriesService.deleteHourEntry(actor, actor.userId, id, revision)
    res.status(204).end()
  } catch (err) {
    sendApiError(res, err, { log: 'HourEntries delete', fallback: DELETE_FAILURE })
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
    sendApiError(res, err, { log: 'HourEntries create (admin)', fallback: SAVE_FAILURE })
  }
}

/**
 * Modifier l'heure déclarée d'un membre (AD-6, étape 0) : le membre cible est
 * le propriétaire de la ligne ; `updated_by` = l'administrateur, et l'heure est
 * validée d'office. Réponse 200 `{ data: AdminHoursItem }` ; 409
 * `HOUR_ENTRY_CHANGED` si elle a changé depuis son affichage.
 * PUT /api/admin/hour-entries/:id
 */
export const updateMemberHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseHourEntryId(req.params.id, 'update')
    const { revision, ...input } = hourEntryUpdateSchema.parse(req.body)
    const target = await hourEntriesService.hourEntryOwner(id, 'update')
    res.json({
      data: await hourEntriesService.updateHourEntry(req.user!, target, id, input, getAdminHoursEntry, revision),
    })
  } catch (err) {
    sendApiError(res, err, { log: 'HourEntries update (admin)', fallback: SAVE_FAILURE })
  }
}

/**
 * Supprimer l'heure déclarée d'un membre (AD-6, étape 0). Réponse 204 ; 404
 * `HOUR_ENTRY_NOT_FOUND` (inconnue, mal formée) ; 409 `HOUR_ENTRY_CHANGED` si
 * elle a changé depuis son affichage.
 * DELETE /api/admin/hour-entries/:id?revision=
 */
export const deleteMemberHourEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseHourEntryId(req.params.id, 'delete')
    const { revision } = hourEntryDeletionQuerySchema.parse(req.query)
    const target = await hourEntriesService.hourEntryOwner(id, 'delete')
    await hourEntriesService.deleteHourEntry(req.user!, target, id, revision)
    res.status(204).end()
  } catch (err) {
    sendApiError(res, err, { log: 'HourEntries delete (admin)', fallback: DELETE_FAILURE })
  }
}
