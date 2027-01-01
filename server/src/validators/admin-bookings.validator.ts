import { z } from 'zod'
import type { AdminBookingInput } from '@timepick/shared'

/** `notify` est obligatoire : le serveur ne choisit pas à la place de l'administrateur. */
export const adminBookingSchema = z.strictObject({
  userId: z.uuid('userId : identifiant de membre attendu'),
  notify: z.boolean({ error: 'notify : booléen attendu (true pour prévenir le membre par e-mail)' }),
}) satisfies z.ZodType<AdminBookingInput>

/** Requête de `DELETE /api/admin/bookings/:id?notify=true|false`. */
export const adminBookingRemovalSchema = z.object({
  notify: z
    .enum(['true', 'false'], { error: 'notify : true ou false attendu (true pour prévenir le membre par e-mail)' })
    .transform((value) => value === 'true'),
})
