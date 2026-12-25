import { z } from 'zod'
import { SHARING_PURPOSES } from '@timepick/shared'

/** Corps de `PUT /api/admin/settings/sharing` : seulement les choix présentés, au moins un. */
export const sharingAnswersSchema = z.strictObject({
  origin: z.enum(['screen', 'settings']),
  answers: z
    .partialRecord(z.enum(SHARING_PURPOSES), z.strictObject({ granted: z.boolean(), version: z.number().int().positive() }))
    .refine((answers) => Object.keys(answers).length > 0, 'Aucun choix envoyé'),
})

/** Corps de `POST /api/admin/settings/sharing/references-sent` : les références affichées, et elles seules. */
export const referencesSentSchema = z.strictObject({ feedbackIds: z.array(z.uuid()).min(1) })

export type ParsedSharingAnswers = z.infer<typeof sharingAnswersSchema>
