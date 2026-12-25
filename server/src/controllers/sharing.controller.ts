import type { Request, Response } from 'express'
import { sendApiError } from '../errors/sendApiError'
import { dismissUnerasable } from '../services/feedback-erasure.service'
import * as sharingService from '../services/sharing.service'
import { referencesSentSchema, sharingAnswersSchema } from '../validators/sharing.validator'

/** GET /api/admin/settings/sharing — réponse `SharingSettings`. */
export const getSharingSettingsHandler = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await sharingService.getSharingSettings() })
  } catch (err) {
    sendApiError(res, err, { log: 'Sharing get', fallback: "Erreur lors du chargement de l'accord" })
  }
}

/**
 * PUT /api/admin/settings/sharing — corps `SharingAnswersInput` ; réponse : l'état à jour.
 * Refus : 409 `SHARING_VERSION_OUTDATED`, 409 `SHARING_ALREADY_ANSWERED` (écran seulement).
 */
export const putSharingSettingsHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const input = sharingAnswersSchema.parse(req.body)
    res.json({ data: await sharingService.answerSharing(req.user!.userId, input) })
  } catch (err) {
    sendApiError(res, err, { log: 'Sharing answer', fallback: "Erreur lors de l'enregistrement de l'accord" })
  }
}

/** POST /api/admin/settings/sharing/references-sent — corps `{ feedbackIds }` ; réponse : l'état à jour. */
export const postReferencesSentHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    await dismissUnerasable(referencesSentSchema.parse(req.body).feedbackIds)
    res.json({ data: await sharingService.getSharingSettings() })
  } catch (err) {
    sendApiError(res, err, { log: 'Sharing references', fallback: "Erreur lors de l'enregistrement" })
  }
}
