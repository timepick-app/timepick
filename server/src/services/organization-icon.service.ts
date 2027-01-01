import sharp from 'sharp'
import { ERROR_CODES } from '@timepick/shared'
import { query } from '../db'
import { HttpError } from '../errors/HttpError'
import { ValidationError } from '../errors/ValidationError'
import { IMAGE_FORMAT_MESSAGE, unsupportedImageMessage } from '../utils/unsupportedImageMessage'
import type { IconCrop } from '../validators/organization-icon.validator'

const ALLOWED_FORMATS: Record<string, true> = { png: true, jpeg: true, webp: true }
/** Même garde que le logo contre les images piégées (50 millions de pixels). */
const MAX_INPUT_PIXELS = 50_000_000
const MIN_SIDE = 48
const ICON_SIZES = [48, 96, 180, 192, 512] as const
const LARGEST_ICON = 512
export type IconSize = (typeof ICON_SIZES)[number]
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 }

const unsupported = (message: string) => new HttpError(415, message, ERROR_CODES.UNSUPPORTED_IMAGE)

/** Dimensions après redressement. Le format vient du contenu, pas du type annoncé. */
async function readDimensions(buffer: Buffer): Promise<{ width: number; height: number }> {
  let metadata: sharp.Metadata
  try {
    metadata = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()
  } catch (err) {
    const message = unsupportedImageMessage(err)
    if (!message) throw err
    throw unsupported(/unsupported image format/i.test(String(err)) ? IMAGE_FORMAT_MESSAGE : message)
  }
  if (!ALLOWED_FORMATS[metadata.format]) throw unsupported(IMAGE_FORMAT_MESSAGE)
  return metadata.autoOrient
}

/** Produit les cinq tailles, dans l'ordre de `ICON_SIZES`. */
async function renderIcon(buffer: Buffer, crop: IconCrop | undefined): Promise<Buffer[]> {
  const { width, height } = await readDimensions(buffer)

  if (crop && (crop.x + crop.size > width || crop.y + crop.size > height)) {
    throw new ValidationError("Le cadre dépasse de l'image")
  }
  const side = crop?.size ?? Math.max(width, height)
  if ((crop?.size ?? Math.min(width, height)) < MIN_SIDE) {
    throw unsupported(`Cette image est trop petite. Utilisez une image d'au moins ${MIN_SIDE} pixels de côté.`)
  }

  try {
    // Redresser AVANT de découper : le cadre est exprimé dans l'image telle que
    // le navigateur l'affiche.
    let pipeline = sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).rotate()
    if (crop) {
      pipeline = pipeline.extract({ left: crop.x, top: crop.y, width: crop.size, height: crop.size })
    }
    // Un seul décodage de l'original ; pas d'agrandissement à cette étape, une
    // petite image perdrait en netteté dans l'onglet.
    const masterSide = Math.min(side, LARGEST_ICON)
    const master = await pipeline
      .resize(masterSide, masterSide, { fit: 'contain', background: WHITE })
      .flatten({ background: WHITE })
      .png()
      .toBuffer()
    return await Promise.all(ICON_SIZES.map((size) => sharp(master).resize(size, size).png().toBuffer()))
  } catch (err) {
    const message = unsupportedImageMessage(err)
    throw message ? unsupported(message) : err
  }
}

/** Remplace l'icône de l'organisation et retourne sa nouvelle version. */
export async function saveOrganizationIcon(buffer: Buffer, crop: IconCrop | undefined): Promise<string> {
  const icons = await renderIcon(buffer, crop)
  const { rows } = await query<{ version: string }>(
    `INSERT INTO organization_icon (id, png_48, png_96, png_180, png_192, png_512)
     VALUES (1, $1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE SET
       version = EXCLUDED.version,
       png_48 = EXCLUDED.png_48,
       png_96 = EXCLUDED.png_96,
       png_180 = EXCLUDED.png_180,
       png_192 = EXCLUDED.png_192,
       png_512 = EXCLUDED.png_512,
       updated_at = NOW()
     RETURNING version`,
    icons,
  )
  return rows[0].version
}

/** Icône personnalisée à la taille demandée ; `null` = icône TimePick. */
export async function getOrganizationIcon(size: IconSize): Promise<{ version: string; png: Buffer } | null> {
  const { rows } = await query<{ version: string; png: Buffer }>(
    `SELECT version, png_${size} AS png FROM organization_icon`,
  )
  return rows[0] ?? null
}

/** Rétablit l'icône TimePick. Sans effet si aucune icône n'est enregistrée. */
export async function deleteOrganizationIcon(): Promise<void> {
  await query('DELETE FROM organization_icon')
}
