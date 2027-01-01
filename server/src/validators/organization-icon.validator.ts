import { z } from 'zod'

/**
 * Cadre carré de l'icône, en pixels de l'image **redressée** (orientation EXIF
 * appliquée, telle que le navigateur l'affiche). Un seul `size` : un cadre non
 * carré n'est pas représentable. Les bornes de l'image se vérifient au
 * traitement, une fois ses dimensions connues.
 */
const iconCropSchema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  size: z.number().int().positive(),
})

export type IconCrop = z.infer<typeof iconCropSchema>

/** Champ multipart `crop` : JSON en texte. Absent ⇒ image gardée entière. */
export const iconCropFieldSchema = z
  .string()
  .transform((raw, ctx): unknown => {
    try {
      return JSON.parse(raw)
    } catch {
      ctx.addIssue({ code: 'custom', message: 'crop doit être un objet JSON' })
      return z.NEVER
    }
  })
  .pipe(iconCropSchema)
  .optional()
