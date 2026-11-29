import type { Request, Response } from 'express'
import { z } from 'zod'
import { ERROR_CODES, HOURS_EXPORT_FORMATS, HOURS_IMPACT_TARGETS, type HoursImpactTarget } from '@timepick/shared'
import { HttpError } from '../errors/HttpError'
import * as attendanceService from '../services/attendance.service'
import * as exercisesService from '../services/exercises.service'
import * as hoursService from '../services/hours.service'
import { exportService } from '../services/export.service'
import { attendanceUpdateSchema } from '../validators/attendance.validator'

/**
 * Heures réalisées et présence (heures & présences). Erreurs en forme
 * étiquetée `{ error: { code, message } }`, comme les exercices.
 */

const uuidSchema = z.uuid()
const exportFormatSchema = z.enum(HOURS_EXPORT_FORMATS)

/** Plafond d'identifiants par appel d'impact : celui des suppressions groupées. */
const IMPACT_MAX_IDS = 100

/**
 * `exerciseId` de la requête, `undefined` s'il est absent (AD-9 : exercice de
 * référence). Un identifiant mal formé est traité comme inconnu (404) plutôt
 * que de laisser PostgreSQL rejeter le cast UUID en 500.
 */
function parseExerciseId(raw: unknown): string | undefined {
  if (raw === undefined) return undefined
  const parsed = uuidSchema.safeParse(raw)
  if (!parsed.success) throw exercisesService.exerciseNotFound()
  return parsed.data
}

function sendError(res: Response, error: unknown, logMessage: string): void {
  if (error instanceof HttpError) {
    res.status(error.statusCode).json({ error: { code: error.code, message: error.message } })
    return
  }
  console.error(`[Hours] ${logMessage}`, error)
  res.status(500).json({ error: { code: ERROR_CODES.INTERNAL_ERROR, message: logMessage } })
}

/** GET /api/admin/hours?exerciseId= — tableau des heures par membre. */
export const getHoursTable = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await hoursService.getHoursTable(parseExerciseId(req.query.exerciseId)) })
  } catch (error) {
    sendError(res, error, 'Erreur lors du calcul du tableau des heures')
  }
}

/**
 * GET /api/admin/hours/export?exerciseId=&format=summary|detail — CSV des
 * heures d'un exercice, résolu comme le tableau. `format` absent ou inconnu ⇒
 * 400 `VALIDATION_ERROR`.
 */
export const exportHours = async (req: Request, res: Response): Promise<void> => {
  try {
    const exportFormat = exportFormatSchema.safeParse(req.query.format)
    if (!exportFormat.success) {
      res.status(400).json({
        error: { code: ERROR_CODES.VALIDATION_ERROR, message: 'format : summary ou detail attendu' },
      })
      return
    }
    const { csvContent, filename } = await exportService.exportHoursCSV(
      parseExerciseId(req.query.exerciseId),
      exportFormat.data,
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(csvContent)
  } catch (error) {
    sendError(res, error, "Erreur lors de l'export des heures")
  }
}

function impactValidationError(message: string): HttpError {
  return new HttpError(400, message, ERROR_CODES.VALIDATION_ERROR)
}

/**
 * Cible d'un appel d'impact : exactement un paramètre parmi `userIds`,
 * `eventIds`, `slotIds`, présent une seule fois, portant 1 à 100 UUID séparés
 * par des virgules. Toute autre forme ⇒ 400 `VALIDATION_ERROR`, avant
 * PostgreSQL : un identifiant mal formé ferait échouer le cast `uuid[]` en 500.
 * Contrairement à `exerciseId`, un identifiant mal formé n'est pas traité en
 * inconnu : dans une liste, le taire fausserait le total sans le dire.
 */
function parseImpactTarget(params: Request['query']): { target: HoursImpactTarget; ids: string[] } {
  const present = HOURS_IMPACT_TARGETS.filter((key) => params[key] !== undefined)
  if (present.length !== 1) {
    throw impactValidationError('Un seul paramètre attendu : userIds, eventIds ou slotIds')
  }
  const target = present[0]
  const raw = params[target]
  if (typeof raw !== 'string' || raw === '') {
    throw impactValidationError(`${target} : liste d'identifiants séparés par des virgules attendue`)
  }
  const ids = raw.split(',')
  if (ids.length > IMPACT_MAX_IDS) {
    throw impactValidationError(`${target} : ${IMPACT_MAX_IDS} identifiants au plus`)
  }
  if (!ids.every((id) => uuidSchema.safeParse(id).success)) {
    throw impactValidationError(`${target} : identifiant mal formé`)
  }
  return { target, ids }
}

/**
 * GET /api/admin/hours/impact?userIds=…|eventIds=…|slotIds=… — heures
 * réalisées que la suppression des cibles ferait disparaître (FR78), pour
 * l'avertissement des dialogues de suppression. Identifiants inconnus : 200,
 * ils ne comptent pour rien (cible déjà supprimée par ailleurs).
 */
export const getHoursImpact = async (req: Request, res: Response): Promise<void> => {
  try {
    const { target, ids } = parseImpactTarget(req.query)
    res.json({ data: await hoursService.getHoursImpact(target, ids) })
  } catch (error) {
    sendError(res, error, "Erreur lors du calcul des heures concernées par la suppression")
  }
}

/**
 * PUT /api/admin/bookings/:id/attendance { absent } — marque absent ou rétablit
 * la présence d'un inscrit. Réservation inconnue ou identifiant mal formé ⇒
 * 404 `BOOKING_NOT_FOUND` ; réservation non comptable ⇒ 409
 * `BOOKING_NOT_ACCOUNTABLE` ; état déjà celui demandé ⇒ 200, `changed: false`.
 */
export const setAttendance = async (req: Request, res: Response): Promise<void> => {
  try {
    const bookingId = uuidSchema.safeParse(req.params.id)
    if (!bookingId.success) throw attendanceService.bookingNotFound()
    const body = attendanceUpdateSchema.safeParse(req.body)
    if (!body.success) {
      res.status(400).json({
        error: { code: ERROR_CODES.VALIDATION_ERROR, message: body.error.issues[0].message },
      })
      return
    }
    res.json({
      data: await attendanceService.setAttendance(bookingId.data, body.data.absent, req.user!.userId),
    })
  } catch (error) {
    sendError(res, error, 'Erreur lors de la modification de la présence')
  }
}
