import { z } from 'zod'

/** Retourne le message de la première erreur Zod, ou un fallback générique. */
export const formatZodError = (error: z.ZodError): string => {
  const firstError = error.issues[0]
  return firstError?.message || 'Données invalides'
}

/**
 * Instant ISO 8601 à décalage explicite (`Z` ou `±hh:mm`), converti en `Date`.
 * Une date-heure naïve (`YYYY-MM-DDTHH:mm`) est refusée : le serveur
 * l'interpréterait dans le fuseau de son process (UTC en conteneur), ni dans
 * celui de l'organisation ni dans celui de la personne qui l'a saisie. Tout
 * schéma Zod de date-heure de l'API passe par ici.
 */
export const offsetInstant = (message = 'Date invalide : instant avec fuseau attendu') =>
  z.iso.datetime({ offset: true, error: message }).pipe(z.coerce.date())
