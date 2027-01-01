export const IMAGE_FORMAT_MESSAGE =
  "Ce format d'image n'est pas pris en charge. Utilisez un fichier JPEG, PNG ou WebP."

/**
 * Traduit un échec de `sharp` dû au fichier fourni en phrase montrable.
 * `null` : l'échec ne vient pas du fichier, à traiter comme une erreur serveur.
 */
export function unsupportedImageMessage(err: unknown): string | null {
  const msg = err instanceof Error ? err.message : String(err)
  if (/limitInputPixels|too large|input image exceeds/i.test(msg)) {
    return 'Cette image est trop grande pour être traitée. Réduisez ses dimensions, puis réessayez.'
  }
  if (/read error|invalid|unsupported|truncated|corrupt|premature end|end of stream/i.test(msg)) {
    return 'Cette image est illisible ou endommagée. Choisissez un autre fichier.'
  }
  return null
}
