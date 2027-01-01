/**
 * Créneau horaire — forme wire (camelCase, shape après snakeToCamelMiddleware).
 *
 * Unifié depuis client/src/types/slot.ts et server/src/services/slot.service.ts.
 * Décisions de contrat wire (G7), lues depuis les endpoints :
 *  • currentBookings → OPTIONNEL. Calculé par un sous-SELECT COUNT dans les GET
 *    (slot.service.ts, slots.public.controller.ts) ; absent des réponses POST
 *    create et PUT update (INSERT/UPDATE RETURNING * ne contient pas de colonne
 *    current_bookings — ce n'est pas une colonne DB).
 *  • cancelledAt / cancellationReason → REQUIS `string | null`. Colonnes DB
 *    (migration 014) toujours retournées par SELECT s.* / RETURNING *, même sur
 *    les writes (null par défaut). Le type client d'origine les déclarait
 *    optionnels (mensonge type pré-existant).
 *  • availablePlaces → OPTIONNEL (calculé sur certains GET publics uniquement).
 *  • volunteers → OPTIONNEL (agrégé via json_agg sur les GET avec
 *    VOLUNTEERS_AGG_FRAGMENT).
 *  • roster → OPTIONNEL, ADMIN SEULEMENT : présent sur la seule liste admin
 *    des créneaux d'un événement (ADMIN_ROSTER_AGG_FRAGMENT). Porte la
 *    présence des inscrits, que les surfaces membre et publique ne voient pas.
 *
 * Helpers runtime (isSlotCancelled, getAvailabilityStatus, getAvailablePlaces,
 * isSlotPast), props UI (SlotDetailDialogProps) et le type UI
 * AvailabilityStatus restent côté client (G3) — seuls les contrats API entrent
 * dans shared.
 */
export interface Volunteer {
  id: string
  name: string | null
}

/**
 * Inscrit d'un créneau vu par un administrateur (détail du créneau), avec sa
 * présence. Jamais servi hors `requireAdmin`.
 */
export interface AdminRosterEntry {
  bookingId: string
  userId: string
  name: string | null
  /** Absence marquée par un administrateur ; présent par défaut. */
  isAbsent: boolean
  /**
   * La réservation compte dans les heures (créneau terminé, non annulé,
   * événement publié), lu dans la vue `accountable_bookings` : seule une
   * réservation comptable se marque absente ou se rétablit.
   */
  isAccountable: boolean
  /** Dernière action de présence (marquage ou rétablissement) ; `null` = jamais. */
  attendanceChangedAt: string | null
  /**
   * Auteur de cette dernière action. `null` alors que `attendanceChangedAt` est
   * renseigné : le compte de l'auteur a été supprimé depuis.
   */
  attendanceChangedBy: { id: string; name: string } | null
  /**
   * Inscription par un administrateur ; `null` = par le membre lui-même, ou
   * origine jamais enregistrée (réservation antérieure à ce suivi).
   */
  adminBookedAt: string | null
  /** Son auteur ; `null` alors que `adminBookedAt` est renseigné : compte supprimé depuis. */
  adminBookedBy: { id: string; name: string } | null
}

/** Corps de `POST /api/admin/slots/:id/bookings` : inscrit un membre sur le créneau. */
export interface AdminBookingInput {
  userId: string
  /** Prévenir le membre par e-mail. */
  notify: boolean
}

export interface Slot {
  id: string
  eventId: string
  startTime: string
  endTime: string
  capacity: number
  description?: string
  currentBookings?: number
  availablePlaces?: number
  volunteers?: Volunteer[] | null
  roster?: AdminRosterEntry[] | null
  cancelledAt: string | null
  cancellationReason: string | null
  /** Type d'heures propre au créneau ; `null` = comme l'événement. */
  hourTypeId: string | null
  createdAt: string
  updatedAt: string
}
