import { z } from 'zod'
import { MEMBER_GROUP_NAME_FORBIDDEN, MEMBER_GROUP_NAME_MAX } from '@timepick/shared'

/** Nom d'un groupe : saisie admin et colonne `groups` de l'import CSV. */
export const memberGroupNameSchema = z
  .string({ error: 'Le nom du groupe est requis' })
  .trim()
  .min(1, 'Le nom du groupe est requis')
  .max(MEMBER_GROUP_NAME_MAX, `Le nom du groupe ne peut pas dépasser ${MEMBER_GROUP_NAME_MAX} caractères`)
  .refine((name) => !MEMBER_GROUP_NAME_FORBIDDEN.test(name), 'Le nom du groupe ne peut contenir ni virgule ni point-virgule')

/** Corps de `POST /api/admin/member-groups` et `PUT /api/admin/member-groups/:id`. */
export const memberGroupInputSchema = z.object({ name: memberGroupNameSchema })

/** Corps de `POST /api/admin/member-groups/:id/members[/remove]`. */
export const memberGroupMembersSchema = z.object({
  userIds: z
    .array(z.uuid({ error: 'Un membre sélectionné est invalide' }), { error: 'Sélectionnez au moins un membre' })
    .min(1, 'Sélectionnez au moins un membre')
    .max(1000, 'Sélectionnez au plus 1000 membres'),
})

/** Corps de `PUT /api/admin/member-groups/visibility`. */
export const memberGroupVisibilitySchema = z.object({
  visibleToMembers: z.boolean({ error: 'visibleToMembers doit être un booléen' }),
})
