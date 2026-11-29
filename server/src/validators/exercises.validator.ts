import { z } from 'zod'

/**
 * Date civile `YYYY-MM-DD` réelle (rejette `2026-02-30`), vérifiée sans jamais
 * construire de `Date` : la valeur reste une chaîne de bout en bout (AD-2).
 */
const isoDate = (label: string) =>
  z
    .string({ error: `La date de ${label} est requise` })
    .regex(/^\d{4}-\d{2}-\d{2}$/, `La date de ${label} doit être au format AAAA-MM-JJ`)
    .refine((value) => {
      const [year, month, day] = value.split('-').map(Number)
      const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
      const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
      return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth[month - 1]
    }, `La date de ${label} n'existe pas dans le calendrier`)

/**
 * Corps de `POST /api/admin/exercises` et `PUT /api/admin/exercises/:id`.
 * Fin ≥ début : un exercice d'un seul jour est valide. Comparer deux chaînes
 * `YYYY-MM-DD` suit l'ordre chronologique.
 */
export const exerciseInputSchema = z
  .object({
    name: z
      .string({ error: "Le nom de l'exercice est requis" })
      .trim()
      .min(1, "Le nom de l'exercice est requis")
      .max(100, "Le nom de l'exercice ne peut pas dépasser 100 caractères"),
    startsOn: isoDate('début'),
    endsOn: isoDate('fin'),
  })
  .refine((input) => input.endsOn >= input.startsOn, {
    message: 'La date de fin doit être égale ou postérieure à la date de début',
    path: ['endsOn'],
  })
