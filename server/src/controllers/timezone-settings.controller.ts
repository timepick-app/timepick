import type { Request, Response } from 'express'
import { ERROR_CODES } from '@timepick/shared'
import { ValidationError } from '../errors/ValidationError'
import { getTimezoneUsage, listAllowedTimezones, saveOrganizationTimezone } from '../services/timezone-settings.service'
import { captureServerError } from '../utils/captureServerError'

/**
 * GET /api/admin/settings/timezones (+ miroir `/api/setup/timezones`)
 * → `{ data: [{ id, utcOffset }] }`, liste admise triée par identifiant.
 */
export const getTimezonesHandler = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await listAllowedTimezones() })
  } catch (error) {
    console.error('[Timezone] Error listing timezones:', error)
    captureServerError(res.req, error)
    res.status(500).json({
      error: { code: ERROR_CODES.INTERNAL_ERROR, message: 'Erreur lors de la récupération des fuseaux horaires' },
    })
  }
}

/**
 * GET /api/admin/settings/timezone/usage → `{ data: { slots, exercises } }`.
 * Pas de miroir setup : l'assistant n'affiche aucune confirmation.
 */
export const getTimezoneUsageHandler = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await getTimezoneUsage() })
  } catch (error) {
    console.error('[Timezone] Error counting slots and exercises:', error)
    captureServerError(res.req, error)
    res.status(500).json({
      error: { code: ERROR_CODES.INTERNAL_ERROR, message: 'Erreur lors du décompte des créneaux et exercices' },
    })
  }
}

/**
 * PUT /api/admin/settings/timezone (+ miroir `/api/setup/timezone`)
 * Body `{ timezone }` → `{ data: { timezone } }`. Un champ absent ou non textuel
 * est un fuseau hors liste comme un autre : même refus `TIMEZONE_NOT_ALLOWED`.
 */
export const putTimezoneHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const requested: unknown = req.body?.timezone
    const timezone = await saveOrganizationTimezone(typeof requested === 'string' ? requested : '')
    res.json({ data: { timezone } })
  } catch (error) {
    if (error instanceof ValidationError) {
      res.status(400).json({ error: { code: error.code, message: error.message } })
      return
    }
    console.error('[Timezone] Error saving timezone:', error)
    captureServerError(res.req, error)
    res.status(500).json({
      error: { code: ERROR_CODES.INTERNAL_ERROR, message: "Erreur lors de l'enregistrement du fuseau horaire" },
    })
  }
}
