/**
 * Vérifie si un événement est ouvert aux réservations (date d'ouverture atteinte).
 *
 * Garde-fou commun aux chemins d'écriture des membres (F-020 —
 * `bookSlot`/`createReservation` relisent `opens_at` avant d'insérer une réservation).
 *
 * @param opensAt - Date d'ouverture ISO ou null (aucune restriction)
 * @returns true si ouvert (ou pas de restriction), false si dans le futur
 */
export function isEventOpen(opensAt: string | null | undefined): boolean {
  if (!opensAt) return true
  return new Date() >= new Date(opensAt)
}
