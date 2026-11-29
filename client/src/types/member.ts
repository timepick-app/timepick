import type { Exercise, HoursTotal } from '@timepick/shared'

/**
 * MemberEvent — événement exposé au membre via `GET /api/me/events`.
 *
 * Miroir camelCase du type serveur (`server/src/services/me.service.ts`,
 * `MemberEvent`). `startDate`/`endDate` sont des chaînes ISO 8601 (ou `null`
 * si l'événement n'a aucun créneau actif). `myBookingCount` exclut les
 * réservations portant sur des créneaux annulés ; `isUpcoming` est vrai tant
 * qu'au moins un créneau actif se termine dans le futur.
 *
 * Ne pas réutiliser le type `Event` admin — la sidebar membre n'a pas besoin
 * de ses champs (D14). Aucun `any`.
 */
export interface MemberEvent {
  uuid: string
  name: string
  startDate: string | null
  endDate: string | null
  myBookingCount: number
  isUpcoming: boolean
}

/**
 * MySlotBooking — créneau réservé par le membre, exposé via `GET /api/me/slots`.
 *
 * Miroir camelCase du type serveur (`server/src/services/me.service.ts`,
 * `MySlotBooking`). Statut calculé par le serveur, précédence
 * `cancelled` > `absent` > `active` : `cancelled`, le créneau a été annulé (il
 * reste visible pour information) ; `absent`, un administrateur a marqué le
 * membre absent (le créneau ne compte pas dans ses heures réalisées ; l'auteur
 * du marquage n'est jamais transmis). Aucun `any`.
 */
export interface MySlotBooking {
  slotUuid: string
  eventUuid: string
  eventName: string
  startTime: string
  endTime: string
  status: 'active' | 'cancelled' | 'absent'
}

/**
 * MyAvailableSlot — créneau libre disponible à la réservation, exposé via
 * `GET /api/me/available-slots`. Limité à 10 résultats max, triés par
 * `startTime ASC`, uniquement dans des événements publiés rattachés au membre
 * et non encore réservés par lui.
 */
export interface MyAvailableSlot {
  slotUuid: string
  eventUuid: string
  eventName: string
  startTime: string
  endTime: string
  availableSpots: number
}

/**
 * MySlotsResponse — enveloppe de réponse `GET /api/me/slots?exerciseId=`
 * (après unwrap `data.data`). `upcoming` : tous les créneaux futurs (annulés
 * inclus), triés ASC. `past` : 20 derniers créneaux passés, tous exercices
 * confondus, triés DESC. `nextCursor` : ISO du dernier créneau passé renvoyé si
 * la page est pleine (20), sinon `null`.
 *
 * `exercise` : exercice résolu par le serveur — celui demandé, sinon la
 * référence ; `null` quand aucune référence n'est désignée, le total court
 * alors depuis le début. `totalRealized` : réservations comptables du membre
 * (créneau terminé, non annulé, événement publié) qui commencent dans cet
 * exercice, absences exclues ; à afficher via `formatMinutes(minutes)`.
 */
export interface MySlotsResponse {
  upcoming: MySlotBooking[]
  past: MySlotBooking[]
  nextCursor: string | null
  exercise: Exercise | null
  totalRealized: HoursTotal
}
