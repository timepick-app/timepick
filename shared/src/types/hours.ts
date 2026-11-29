/**
 * Contrats wire de l'épic « Heures & présences » (shape camelCase — après
 * snakeToCamelMiddleware).
 *
 * Dates d'exercice : chaînes `YYYY-MM-DD` dans les deux sens, jamais des `Date`
 * (une borne de jour civil n'a pas de fuseau ; la convertir la décale d'un jour
 * selon le fuseau du process ou du navigateur). L'appartenance d'un créneau à un
 * exercice se calcule côté serveur, en heure de l'organisation.
 */

/** Exercice : période nommée servant de filtre de lecture aux heures. */
export interface Exercise {
  id: string
  name: string
  /** Premier jour inclus, `YYYY-MM-DD`. */
  startsOn: string
  /** Dernier jour inclus, `YYYY-MM-DD` (≥ `startsOn`). */
  endsOn: string
  /** Exercice affiché par défaut ; au plus un, zéro possible. */
  isReference: boolean
  /** Dernier jour écoulé en heure de l'organisation — calculé par le serveur. */
  isEnded: boolean
}

/** Corps de `POST /api/admin/exercises` et `PUT /api/admin/exercises/:id`. */
export interface ExerciseInput {
  name: string
  startsOn: string
  endsOn: string
}

/**
 * Total d'heures réalisées. L'unité canonique est la minute entière : tout total
 * est une somme de `duration_minutes` (vue `accountable_bookings`). `hours` en
 * dérive côté serveur, `ROUND(minutes / 60.0, 2)` — jamais l'inverse, pour que
 * la somme d'un détail égale toujours sa synthèse.
 */
export interface HoursTotal {
  minutes: number
  /** Heures décimales, deux chiffres après la virgule. */
  hours: number
}

/**
 * Ligne du tableau des heures (`GET /api/admin/hours`) : un membre ou un
 * administrateur ayant au moins une réservation comptable dans l'exercice,
 * absences comprises — un membre qui n'a que des absences y figure à 0 h.
 */
export interface MemberHoursRow {
  userId: string
  firstName: string
  lastName: string | null
  /** Réservations comptables non absentes. */
  realizedSlots: number
  /** Somme de leurs durées. */
  realized: HoursTotal
  /** Réservations comptables marquées absentes. */
  absences: number
}

/**
 * Réponse de `GET /api/admin/hours?exerciseId=`. Le serveur résout l'exercice :
 * `exerciseId` absent ⇒ exercice de référence ; aucune référence ⇒
 * `exercise: null` et aucune ligne (le client invite à en choisir un).
 */
export interface HoursTable {
  exercise: Exercise | null
  rows: MemberHoursRow[]
}

/**
 * Formats de `GET /api/admin/hours/export?format=` : `summary`, une ligne par
 * membre (mêmes chiffres que le tableau) ; `detail`, une ligne par réservation
 * comptable de l'exercice.
 */
export const HOURS_EXPORT_FORMATS = ['summary', 'detail'] as const
export type HoursExportFormat = (typeof HOURS_EXPORT_FORMATS)[number]

/** Corps de `PUT /api/admin/bookings/:id/attendance` : marquer absent ou rétablir. */
export interface AttendanceUpdate {
  absent: boolean
}

/**
 * Réponse de `PUT /api/admin/bookings/:id/attendance`. `changed: false` : la
 * réservation était déjà dans l'état demandé, rien n'a été écrit (ni auteur ni
 * date de la dernière action modifiés).
 */
export interface AttendanceResult {
  bookingId: string
  isAbsent: boolean
  changed: boolean
}

/**
 * Cibles de `GET /api/admin/hours/impact` : un seul paramètre par appel, liste
 * d'identifiants séparés par des virgules (`?userIds=a,b`). Membres et
 * événements supprimés, créneaux annulés.
 */
export const HOURS_IMPACT_TARGETS = ['userIds', 'eventIds', 'slotIds'] as const
export type HoursImpactTarget = (typeof HOURS_IMPACT_TARGETS)[number]

/**
 * Réponse de `GET /api/admin/hours/impact` : heures réalisées qu'une
 * suppression ferait disparaître, tous exercices confondus. Réservations
 * comptables non absentes des cibles ; un identifiant inconnu ne compte pour
 * rien.
 */
export interface HoursImpact {
  realized: HoursTotal
  /** Nombre de ces réservations. */
  bookings: number
}
