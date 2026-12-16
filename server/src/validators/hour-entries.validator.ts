import { z } from 'zod'
import { HOUR_ENTRY_COMMENT_MAX, HOUR_ENTRY_MAX_MINUTES } from '@timepick/shared'
import { offsetInstant } from './zod-utils'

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
    // Élagué ; vide ⇒ NULL ; caractères de contrôle refusés, sauf le saut de ligne.
    comment: z
      .string()
      // Saut de ligne Windows ramené à `\n` avant le contrôle des caractères.
      .transform((value) => value.replace(/\r\n?/g, '\n'))
      .pipe(
        z
          .string()
          .trim()
          .max(HOUR_ENTRY_COMMENT_MAX, `Le commentaire ne peut pas dépasser ${HOUR_ENTRY_COMMENT_MAX} caractères`)
          .regex(/^(?:[^\p{Cc}]|\n)*$/u, 'Le commentaire contient un caractère non autorisé'),
      )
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

export type ParsedHourEntryInput = z.infer<typeof hourEntryInputSchema>
