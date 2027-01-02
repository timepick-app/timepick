import { z } from 'zod'
import { HOUR_ENTRY_COMMENT_MAX, HOUR_ENTRY_MAX_MINUTES } from '@timepick/shared'
import { revisionSchema } from './hour-validation.validator'
import { multilineText, offsetInstant } from './zod-utils'

const MAX_DURATION_MS = HOUR_ENTRY_MAX_MINUTES * 60 * 1000

const bothDates = (data: { startTime: unknown; endTime: unknown }): boolean =>
  data.startTime instanceof Date && data.endTime instanceof Date

/**
 * Corps de `POST /api/me/hour-entries` (AD-6, wire `HourEntryInput`).
 * `strictObject` : un `userId` (ou toute clé inconnue) est refusé, le
 * propriétaire ne vient jamais du corps. Ordre et durée sont garantis par les
 * `CHECK` de la table (AD-3) et répétés ici pour un message propre.
 */
export const hourEntryInputSchema = z
  .strictObject({
    hourTypeId: z.uuid("Type d'heures invalide"),
    eventId: z.uuid('Événement invalide').nullable(),
    startTime: offsetInstant('Début invalide'),
    endTime: offsetInstant('Fin invalide'),
    // Vide ⇒ NULL.
    comment: multilineText('Le commentaire', HOUR_ENTRY_COMMENT_MAX)
      .nullish()
      .transform((value) => (value ? value : null)),
  })
  // Zod 4 exécute ces contrôles croisés même quand un instant est déjà refusé
  // (format non bloquant) : ils ne jugent que deux `Date`.
  .refine((data) => !bothDates(data) || data.endTime > data.startTime, {
    message: 'La fin doit être après le début',
    path: ['endTime'],
  })
  .refine((data) => !bothDates(data) || data.endTime.getTime() - data.startTime.getTime() <= MAX_DURATION_MS, {
    message: `Une déclaration dure au plus ${HOUR_ENTRY_MAX_MINUTES / 60}h.`,
    path: ['endTime'],
  })

/**
 * Corps de `PUT /api/me/hour-entries/:id` et `PUT /api/admin/hour-entries/:id`
 * (wire `HourEntryUpdate`) : la révision affichée en plus, pour qu'un formulaire
 * périmé n'écrase ni une correction du membre ni celle d'un administrateur.
 */
export const hourEntryUpdateSchema = hourEntryInputSchema.safeExtend({ revision: revisionSchema })

/** `?revision=` des suppressions d'une heure : la révision affichée. */
export const hourEntryDeletionQuerySchema = z.object({ revision: z.coerce.number('Révision invalide').pipe(revisionSchema) })

export type ParsedHourEntryInput = z.infer<typeof hourEntryInputSchema>
