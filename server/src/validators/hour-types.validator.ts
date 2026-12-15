import { z } from 'zod'
import { HOUR_TYPE_CODE_PATTERN, HOUR_TYPE_COLORS, HOUR_TYPE_NAME_MAX } from '@timepick/shared'

/** Corps de `POST /api/admin/hour-types` et `PUT /api/admin/hour-types/:id`. */
export const hourTypeInputSchema = z.object({
  name: z
    .string({ error: "Le nom du type d'heures est requis" })
    .trim()
    .min(1, "Le nom du type d'heures est requis")
    .max(HOUR_TYPE_NAME_MAX, `Le nom du type d'heures ne peut pas dépasser ${HOUR_TYPE_NAME_MAX} caractères`),
  // Lettres et chiffres seulement : ni espace, ni caractère invisible ou de
  // contrôle du sens d'écriture (AD-12). Stocké élagué.
  code: z
    .string({ error: 'Le code court est requis' })
    .trim()
    .regex(HOUR_TYPE_CODE_PATTERN, 'Le code court compte 1 ou 2 lettres ou chiffres'),
  // Une clé de la série, ou `#rrggbb` mis en minuscules avant écriture : le
  // CHECK de la base n'admet que les minuscules (sinon erreur 500).
  color: z.union(
    [
      z.enum(HOUR_TYPE_COLORS),
      z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .transform((value) => value.toLowerCase()),
    ],
    { error: 'La couleur est une couleur de la série ou un code #RRGGBB' },
  ),
})

/** Remplaçant facultatif de `DELETE /api/admin/hour-types/:id?replacementId=`. */
export const replacementIdSchema = z.uuid({ error: 'Le type de remplacement est invalide' }).optional()
