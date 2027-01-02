/**
 * Contrats wire de l'épic « Heures & présences » (shape camelCase — après
 * snakeToCamelMiddleware).
 *
 * Dates d'exercice : chaînes `YYYY-MM-DD` dans les deux sens, jamais des `Date`
 * (une borne de jour civil n'a pas de fuseau ; la convertir la décale d'un jour
 * selon le fuseau du process ou du navigateur). L'appartenance d'un créneau à un
 * exercice se calcule côté serveur, en heure de l'organisation.
 */

import type { ErrorCode } from '../errorCodes'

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
 * Série catégorielle du Design System (AD-12) : clés des 8 couleurs par
 * défaut d'un type d'heures, dans l'ordre de proposition. Liste unique :
 * recopiée dans le `CHECK` de `hour_types.color` (un test compare les deux),
 * clés des variantes de la pastille côté client.
 */
export const HOUR_TYPE_COLORS = ['blue', 'amber', 'green', 'rose', 'violet', 'teal', 'orange', 'slate'] as const
export type HourTypeColorKey = (typeof HOUR_TYPE_COLORS)[number]

/**
 * Bornes de saisie du domaine heures, appliquées deux fois avec la même valeur :
 * par le validateur Zod du serveur (refus 400) et par le formulaire client
 * (compteur, contrôle avant envoi).
 */

/** Longueur maximale du commentaire d'une déclaration d'heures, après élagage. */
export const HOUR_ENTRY_COMMENT_MAX = 500

/** Longueur maximale du motif de refus d'une déclaration, après élagage. */
export const HOUR_ENTRY_REJECTION_REASON_MAX = 500

/** Nombre maximal de déclarations validées en un appel. */
export const HOUR_ENTRIES_VALIDATION_MAX = 100

/** Durée maximale d'une déclaration d'heures, en minutes (24 h). */
export const HOUR_ENTRY_MAX_MINUTES = 24 * 60

/** Longueur maximale du nom d'un type d'heures, après élagage. */
export const HOUR_TYPE_NAME_MAX = 60

/** Code court d'un type d'heures : 1 ou 2 lettres ou chiffres, sans espace ni caractère invisible. */
export const HOUR_TYPE_CODE_PATTERN = /^[\p{L}\p{N}]{1,2}$/u

/** Couleur d'un type : une clé de la série, ou une couleur personnalisée `#rrggbb` (minuscules). */
export type HourTypeColor = HourTypeColorKey | `#${string}`

/**
 * Type d'heures : catégorie dans laquelle les heures sont comptées. Au moins
 * un type existe toujours, exactement un est le type par défaut.
 */
export interface HourType {
  id: string
  name: string
  /** Code court de la pastille : 1 ou 2 lettres ou chiffres, unique sans casse. */
  code: string
  color: HourTypeColor
  /** Type reçu par tout événement créé sans type explicite. */
  isDefault: boolean
}

/** Corps de `POST /api/admin/hour-types` et `PUT /api/admin/hour-types/:id`. */
export interface HourTypeInput {
  /** 1 à 60 caractères après élagage, unique sans casse ni espaces de bord. */
  name: string
  /** Élagué, `/^[\p{L}\p{N}]{1,2}$/u`, unique sans casse. */
  code: string
  /** Clé de `HOUR_TYPE_COLORS` ou `#rrggbb` (majuscules acceptées, stockée en minuscules). */
  color: string
}

/**
 * Volumes portés par un type (`GET /api/admin/hour-types/:id/usage`) : ce que
 * sa suppression réaffecterait au remplaçant. `slots` ne compte que les
 * créneaux ayant leur propre type ; `entries`, les heures déclarées.
 */
export interface HourTypeUsage {
  events: number
  slots: number
  entries: number
}

/** Ligne de `GET /api/admin/hour-types` : le type et ses volumes. */
export interface AdminHourType extends HourType {
  usage: HourTypeUsage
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
 * administrateur ayant au moins une réservation comptable (absences comprises)
 * ou une heure déclarée dans l'exercice — un membre qui n'a que des absences y
 * figure à 0 h.
 */
export interface MemberHoursRow {
  userId: string
  firstName: string
  lastName: string | null
  /** Réservations comptables non absentes, tous types. */
  realizedSlots: number
  /**
   * Heures réalisées par type (AD-5) : réservations non absentes et heures
   * déclarées, un élément par type existant, zéros compris, dans l'ordre de
   * `HoursTable.hourTypes`.
   */
  totals: HoursTypeTotal[]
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
  hourTypes: HourType[]
  rows: MemberHoursRow[]
}

/**
 * Formats de `GET /api/admin/hours/export?format=` : `summary`, une ligne par
 * membre (mêmes chiffres que le tableau, par type) ; `detail`, une ligne par
 * réservation comptable et par heure déclarée de l'exercice.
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
 * Total d'un type d'heures (AD-5). Toute réponse portant des totaux en donne
 * un par type existant, zéros compris, dans l'ordre des types (`position`,
 * puis création), avec la liste `hourTypes` dans la même réponse. Jamais de
 * somme inter-types.
 */
export interface HoursTypeTotal {
  hourTypeId: string
  total: HoursTotal
}

/**
 * Réponse de `GET /api/admin/hours/impact` : heures qu'une suppression ferait
 * disparaître, par type, tous exercices confondus (vue `accountable_hours`).
 * Membres : réservations comptables non absentes ET heures déclarées (supprimées
 * avec le compte). Événements et créneaux : réservations seulement (les heures
 * déclarées rattachées sont conservées). Un identifiant inconnu ne compte pour
 * rien.
 */
export interface HoursImpact {
  hourTypes: HourType[]
  realized: HoursTypeTotal[]
  /** Nombre de réservations comptées. */
  bookings: number
  /** Nombre d'heures déclarées comptées ; toujours 0 pour un événement ou un créneau. */
  entries: number
  /** Heures en attente de validation supprimées avec le membre, jamais comprises dans `realized`. */
  pending: HoursTypeTotal[]
  /** Nombre de déclarations en attente ; toujours 0 pour un événement ou un créneau. */
  pendingEntries: number
}

/**
 * Trace d'une écriture d'administrateur sur une heure déclarée, côté membre
 * (AD-8) : jamais l'identité de l'auteur. `created` : ajoutée par un autre
 * que le membre et jamais modifiée ; `modified` : dernière modification par
 * un autre que le membre. Un auteur supprimé compte comme « autre ».
 */
export interface ChangedByAdmin {
  at: string
  kind: 'created' | 'modified'
}

/** Champs communs d'une ligne de `GET /api/me/hours`. Instants ISO. */
interface MyHoursItemBase {
  id: string
  hourTypeId: string
  startTime: string
  endTime: string
  durationMinutes: number
}

/** Créneau comptable du membre (absences comprises) ; `id` = réservation. */
export interface MyHoursBookingItem extends MyHoursItemBase {
  source: 'booking'
  eventId: string
  eventName: string
  isAbsent: boolean
}

/**
 * Statut d'une heure déclarée : seule une heure validée compte dans les totaux.
 * Décidé par le serveur, jamais accepté du client.
 */
export type HourEntryStatus = 'pending' | 'validated' | 'rejected'

/** Heure déclarée du membre ; `id` = heure déclarée. */
export interface MyHoursEntryItem extends MyHoursItemBase {
  source: 'entry'
  /** `null` : aucun événement, ou événement supprimé depuis. */
  eventId: string | null
  eventName: string | null
  comment: string | null
  status: HourEntryStatus
  /**
   * Date de la dernière décision d'un administrateur, sans son identité (AD-8) ;
   * `null` : en attente, ou validée d'office.
   */
  reviewedAt: string | null
  /** Motif du refus ; `null` si l'heure n'est pas refusée. */
  rejectionReason: string | null
  /** Augmente à chaque modification ; renvoyée avec toute modification ou décision. */
  revision: number
  changedByAdmin: ChangedByAdmin | null
}

export type MyHoursItem = MyHoursBookingItem | MyHoursEntryItem

/**
 * Réponse de `GET /api/me/hours?exerciseId=` : exercice résolu (référence par
 * défaut ; `null` sans référence, tout est alors compté depuis le début),
 * totaux par type (AD-5) et lignes, du plus récent au plus ancien. `totals` ne
 * compte que les heures validées ; `items` liste tous les statuts.
 */
export interface MyHours {
  exercise: Exercise | null
  hourTypes: HourType[]
  totals: HoursTypeTotal[]
  /** Heures en attente du même exercice, à montrer à côté de `totals`, jamais additionnées. */
  pendingTotals: HoursTypeTotal[]
  /** Les déclarations du membre attendent une validation (réglage activé, membre non administrateur). */
  validationRequired: boolean
  items: MyHoursItem[]
  /** Déclarations en attente ou refusées, tous exercices et hors exercice, de la plus récente à la plus ancienne. */
  unvalidatedEntries: MyHoursEntryItem[]
}

/**
 * Dernière écriture d'une heure déclarée, côté admin (AD-8) : l'auteur est
 * nommé ; `by: null` = compte supprimé depuis. `created` : jamais modifiée
 * depuis sa création.
 */
export interface HourEntryLastChange {
  kind: 'created' | 'modified'
  at: string
  by: { firstName: string; lastName: string | null } | null
}

/** Dernière décision sur une heure déclarée, côté admin ; `by: null` = compte supprimé depuis. */
export interface HourEntryReview {
  at: string
  by: { firstName: string; lastName: string | null } | null
}

/** Heure déclarée d'un membre vue par un administrateur (`GET /api/admin/users/:id/hours`). */
export interface AdminHoursEntryItem extends Omit<MyHoursEntryItem, 'changedByAdmin' | 'reviewedAt' | 'rejectionReason'> {
  lastChange: HourEntryLastChange
  /** `null` : en attente, ou validée d'office. */
  review: HourEntryReview | null
  /** Motif du dernier refus ; reste présent quand le membre a corrigé l'heure et qu'elle attend de nouveau. */
  rejectionReason: string | null
}

/** Ligne de `GET /api/admin/hour-entries` : déclaration et son membre. */
export interface DeclaredHourEntry extends AdminHoursEntryItem {
  member: { id: string; firstName: string; lastName: string | null }
}

/** Tris de `GET /api/admin/hour-entries`. */
export const HOUR_ENTRIES_SORTS = ['startTime', 'member', 'durationMinutes'] as const
export type HourEntriesSort = (typeof HOUR_ENTRIES_SORTS)[number]

/** Réponse de `GET /api/admin/hour-entries` : une page de déclarations, tous exercices et hors exercice. */
export interface DeclaredHourEntries {
  hourTypes: HourType[]
  /** Déclarations correspondant aux filtres, toutes pages confondues. */
  total: number
  entries: DeclaredHourEntry[]
}

/** Heure déclarée et la révision affichée : la décision ne porte que sur cette version. */
export interface HourEntryRef {
  id: string
  revision: number
}

/** Corps de `POST /api/admin/hour-entries/validation` : 1 à `HOUR_ENTRIES_VALIDATION_MAX` déclarations distinctes. */
export interface HourEntriesValidationInput {
  entries: HourEntryRef[]
}

/** Réponse de `POST /api/admin/hour-entries/validation` : les déclarations non validées et la raison de chacune. */
export interface HourEntriesValidationResult {
  validated: number
  failures: Array<{
    id: string
    code: ErrorCode
    message: string
    /** Heure en conflit d'un `HOUR_ENTRY_OVERLAP`, sinon `null`. */
    conflict: HourEntryConflict | null
  }>
}

/** Corps de `POST /api/admin/hour-entries/:id/rejection`. */
export interface HourEntryRejectionInput {
  revision: number
  /** 1 à `HOUR_ENTRY_REJECTION_REASON_MAX` caractères après élagage, montré au membre. */
  reason: string
}

/** Réponse de `GET /api/admin/hours/validation` : réglage et nombre de déclarations en attente. */
export interface HourValidationSetting {
  enabled: boolean
  pendingEntries: number
}

/**
 * Réponse de `PUT /api/admin/hours/validation` `{ enabled }`. `validated` :
 * déclarations en attente validées par la désactivation.
 */
export interface HourValidationUpdateResult {
  enabled: boolean
  validated: number
}

export type AdminHoursItem = MyHoursBookingItem | AdminHoursEntryItem

/**
 * Réponse de `GET /api/admin/users/:id/hours?exerciseId=` : même résolution
 * d'exercice et mêmes totaux que `GET /api/me/hours` (NFR-HD1), lignes du plus
 * récent au plus ancien, auteurs nommés.
 */
export interface AdminMemberHours {
  exercise: Exercise | null
  hourTypes: HourType[]
  totals: HoursTypeTotal[]
  items: AdminHoursItem[]
  /** Déclarations en attente ou refusées datées hors de l'exercice affiché, de la plus récente à la plus ancienne ; absentes de `items`. */
  unvalidatedElsewhere: AdminHoursEntryItem[]
}

/**
 * Corps de `POST /api/me/hour-entries` (AD-6). Le propriétaire n'en fait
 * jamais partie : c'est le membre connecté (ou, côté admin, le membre de
 * l'URL). Instants ISO à décalage explicite ; la règle « fin ≤ début ⇒
 * lendemain » est appliquée par le client avant l'envoi.
 */
export interface HourEntryInput {
  hourTypeId: string
  /** `null` : aucun événement. */
  eventId: string | null
  startTime: string
  endTime: string
  /** 500 caractères au plus ; vide ou absent ⇒ `null`. */
  comment?: string | null
}

/** Corps de `PUT /api/me/hour-entries/:id` et `PUT /api/admin/hour-entries/:id` : la révision affichée accompagne la saisie. */
export interface HourEntryUpdate extends HourEntryInput {
  revision: number
}

/**
 * Heure en conflit d'un refus `409 HOUR_ENTRY_OVERLAP` (`details`) : la
 * première, par début, des heures déclarées non refusées et des créneaux du
 * membre qui chevauchent la saisie.
 */
export interface HourEntryConflict {
  startTime: string
  endTime: string
  eventName: string | null
  source: 'booking' | 'entry'
  /** `validated` pour un créneau. */
  status: Exclude<HourEntryStatus, 'rejected'>
}

/**
 * Réponse de `GET /api/me/hour-entries/last` : type et durée de la dernière
 * heure déclarée par le membre lui-même (valeurs par défaut du formulaire),
 * `null` s'il n'en a jamais déclaré.
 */
export interface LastHourEntry {
  hourTypeId: string
  durationMinutes: number
}
