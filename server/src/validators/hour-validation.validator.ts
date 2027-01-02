import { z } from 'zod'
import {
  HOUR_ENTRIES_SORTS,
  HOUR_ENTRIES_VALIDATION_MAX,
  HOUR_ENTRY_REJECTION_REASON_MAX,
  type HourEntryStatus,
} from '@timepick/shared'
import { multilineText } from './zod-utils'

/** Révision affichée d'une heure déclarée : la décision ne porte que sur elle. */
export const revisionSchema = z.int('Révision invalide').positive('Révision invalide')

const HOUR_ENTRY_STATUSES = ['pending', 'validated', 'rejected'] as const satisfies readonly HourEntryStatus[]

/** Filtres, tri et page de `GET /api/admin/hour-entries` ; `status` : valeurs séparées par des virgules, absent = tous. */
export const hourEntriesQuerySchema = z.object({
  status: z
    .string('Statut invalide')
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(HOUR_ENTRY_STATUSES, 'Statut invalide')))
    .optional(),
  search: z.string('Recherche invalide').trim().max(200, 'Recherche trop longue').default(''),
  sort: z.enum(HOUR_ENTRIES_SORTS, 'Tri invalide').default('startTime'),
  order: z.enum(['asc', 'desc'], 'Ordre invalide').default('desc'),
  page: z.coerce.number('Page invalide').int('Page invalide').min(1, 'Page invalide').max(1_000_000, 'Page invalide').default(1),
  limit: z.coerce
    .number('Limite invalide')
    .int('Limite invalide')
    .min(1, 'Limite invalide')
    // Une page entière doit pouvoir se valider en un envoi.
    .max(HOUR_ENTRIES_VALIDATION_MAX, 'Limite invalide')
    .default(10),
})
export type HourEntriesQuery = z.infer<typeof hourEntriesQuerySchema>

/** Corps de `POST /api/admin/hour-entries/validation` (wire `HourEntriesValidationInput`). */
export const hourEntriesValidationSchema = z.strictObject({
  entries: z
    .array(z.strictObject({ id: z.uuid('Déclaration invalide'), revision: revisionSchema }))
    .min(1, 'Sélectionnez au moins une déclaration')
    .max(HOUR_ENTRIES_VALIDATION_MAX, `Sélectionnez au plus ${HOUR_ENTRIES_VALIDATION_MAX} déclarations`)
    .refine((entries) => new Set(entries.map(({ id }) => id)).size === entries.length, 'Une déclaration est en double'),
})

/** Corps de `POST /api/admin/hour-entries/:id/rejection` (wire `HourEntryRejectionInput`). */
export const hourEntryRejectionSchema = z.strictObject({
  revision: revisionSchema,
  reason: multilineText('Le motif', HOUR_ENTRY_REJECTION_REASON_MAX).refine((value) => value !== '', 'Indiquez le motif du refus'),
})

/** Corps de `PUT /api/admin/hours/validation`. */
export const hourValidationSettingSchema = z.strictObject({
  enabled: z.boolean({ error: 'enabled doit être un booléen' }),
})
