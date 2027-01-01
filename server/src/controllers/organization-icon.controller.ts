import type { Request, Response } from 'express'
import { ERROR_CODES } from '@timepick/shared'
import { sendApiError } from '../errors/sendApiError'
import { ValidationError } from '../errors/ValidationError'
import { deleteOrganizationIcon, saveOrganizationIcon } from '../services/organization-icon.service'
import { iconCropFieldSchema } from '../validators/organization-icon.validator'

/**
 * POST /api/admin/settings/organization/icon (+ miroir `/api/setup/organization/icon`)
 *
 * multipart : fichier `icon` (5 Mo, plafond posé par le routeur) et `crop`
 * facultatif, JSON `{ x, y, size }`.
 */
export const uploadOrganizationIconHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      throw new ValidationError('Aucun fichier reçu. Sélectionnez un fichier, puis réessayez.', ERROR_CODES.NO_FILE_RECEIVED)
    }
    if (req.file.size === 0) {
      throw new ValidationError('Ce fichier est vide. Choisissez un autre fichier.', ERROR_CODES.EMPTY_FILE)
    }
    const crop = iconCropFieldSchema.parse(req.body.crop)
    const iconVersion = await saveOrganizationIcon(req.file.buffer, crop)
    res.json({ data: { iconVersion } })
  } catch (error) {
    sendApiError(res, error, { log: 'Organization icon', fallback: "Erreur lors de l'enregistrement de l'icône" })
  }
}

/** DELETE /api/admin/settings/organization/icon (+ miroir setup) : rétablit l'icône TimePick. */
export const deleteOrganizationIconHandler = async (_req: Request, res: Response): Promise<void> => {
  try {
    await deleteOrganizationIcon()
    res.status(204).send()
  } catch (error) {
    sendApiError(res, error, { log: 'Organization icon', fallback: "Erreur lors du rétablissement de l'icône" })
  }
}
