import type { PoolClient } from 'pg'
import { query } from '../db'
import type { z } from 'zod'
import type { patchMeProfileSchema } from '../validators/user.validator'
import { NotFoundError } from '../errors/NotFoundError'
import { ValidationError } from '../errors/ValidationError'
import {
  ERROR_CODES,
  type HourEntryStatus,
  type MemberGroup,
  type MyHoursEntryItem,
  type MyHoursItem,
} from '@timepick/shared'
import { startsInExerciseSql } from '../utils/orgTimezone'
import * as exercisesService from './exercises.service'
import type { ExerciseRow } from './exercises.service'
import { needsValidation } from './hour-validation.service'
import { getHoursByType, getPendingHoursByType, type HoursByType } from './hours.service'
import type { HoursActor } from './hoursPolicy'
import { getVisibleGroupsOf } from './member-groups.service'

/**
 * Forme d'une row DB brute (snake_case) retournée par la requête /me/events.
 * Privée : seul le service connaît la forme colonne. Le contrôleur et le client
 * consomment la forme camelCase {@link MemberEvent}.
 */
interface MemberEventRow {
  uuid: string
  name: string
  // MIN/MAX sur TIMESTAMPTZ → pg désérialise en objet Date (ou null si aucun slot).
  start_date: Date | null
  end_date: Date | null
  my_booking_count: number
  is_upcoming: boolean
  hour_type_id: string
}

/**
 * Statut d'une réservation à venir du membre dans `GET /api/me/slots` :
 * `cancelled` si le créneau a été annulé, sinon `active`. Une absence ne se
 * marque que sur un créneau terminé : elle n'apparaît que dans `/api/me/hours`.
 */
type MySlotStatus = 'active' | 'cancelled'

/**
 * Row DB brute (snake_case) retournée par la requête /me/slots. Privée : seul
 * le service connaît la forme colonne. Les contrôleurs et clients consomment
 * la forme camelCase {@link MySlotBooking}.
 *
 * `status` est DÉRIVÉ (la table `bookings` n'a pas de colonne status — clé #1).
 * Les slots annulés sont volontairement conservés pour signaler l'annulation
 * au membre (clé #2).
 */
interface MySlotBookingRow {
  slot_uuid: string
  event_uuid: string
  event_name: string
  description: string | null
  start_time: Date
  end_time: Date
  status: MySlotStatus
}

/**
 * Row DB brute (snake_case) retournée par la requête /me/available-slots.
 * `available_spots` est calculée en sous-requête (clé #4 : `s.booked_count`
 * n'existe pas comme colonne) : `capacity - COUNT(bookings)`.
 */
interface MyAvailableSlotRow {
  slot_uuid: string
  event_uuid: string
  event_name: string
  description: string | null
  start_time: Date
  end_time: Date
  available_spots: number
}

/**
 * Forme d'une row DB brute (snake_case) de la table `users` retournée par
 * `GET / PATCH /api/me/profile`. Privée : seul le service connaît la forme
 * colonne. La conversion en camelCase est assurée par `snakeToCamelMiddleware`
 * au niveau réponse (le contrôleur renvoie la row brute).
 */
interface MyProfileRow {
  id: string
  email: string
  first_name: string
  last_name: string | null
  profession: string | null
  informations: string | null
  phone: string | null
  role: 'user' | 'admin'
  created_at: Date
  updated_at?: Date
  /** Groupes du membre ; absent si l'organisation ne les montre pas aux membres. */
  groups?: MemberGroup[]
}

/**
 * Entrée validée du PATCH profile = forme inférée du Zod `patchMeProfileSchema`
 * (sans `role`, sans `email`). Tous les champs sont optionnels (PATCH partiel).
 */
type UpdateMyProfileInput = z.infer<typeof patchMeProfileSchema>

/**
 * Événement exposé au membre via `GET /api/me/events`.
 *
 * Champs en camelCase (forme après conversion, ce que le client reçoit).
 * `startDate`/`endDate` sont des chaînes ISO 8601 (ou `null` si l'événement
 * n'a aucun créneau actif). `myBookingCount` exclut les réservations portant sur
 * des créneaux annulés (D4). `isUpcoming` est vrai tant qu'au moins un créneau
 * actif se termine dans le futur (D3).
 */
export interface MemberEvent {
  uuid: string
  name: string
  startDate: string | null
  endDate: string | null
  myBookingCount: number
  isUpcoming: boolean
  /** Type d'heures de l'événement : proposé par le formulaire de déclaration. */
  hourTypeId: string
}

/**
 * Booking du membre exposé dans `upcoming` de `GET /api/me/slots`.
 *
 * Miroir camelCase de la row DB {@link MySlotBookingRow}. `startTime`/`endTime`
 * sont des chaînes ISO 8601 (conversion explicite côté service, comme
 * `MemberEvent`). `status` : 'cancelled' pour un slot annulé (le booking est
 * conservé pour signaler l'annulation au membre, clé #2), sinon 'active'.
 */
export interface MySlotBooking {
  slotUuid: string
  eventUuid: string
  eventName: string
  /** Description du créneau (« Buvette »), facultative. */
  description: string | null
  startTime: string
  endTime: string
  status: MySlotStatus
}

/**
 * Créneau futur libre exposé par `GET /api/me/available-slots`. Miroir camelCase
 * de {@link MyAvailableSlotRow}. `availableSpots` = `capacity - bookings`.
 */
export interface MyAvailableSlot {
  slotUuid: string
  eventUuid: string
  eventName: string
  /** Description du créneau (« Buvette »), facultative. */
  description: string | null
  startTime: string
  endTime: string
  availableSpots: number
}

/** Réponse de `GET /api/me/slots` : créneaux à venir, triés par début. */
export interface MySlotsResult {
  upcoming: MySlotBooking[]
}

/**
 * Requête SQL cible (décisions D2-D5, D10) :
 *  - `startDate`/`endDate` dérivés de `slots` (MIN/MAX), PAS de la colonne
 *    legacy `events.end_date` ni du cache `events."end"` (D2/D5).
 *  - `LATERAL` isole chaque sous-calcul (période + compteur bookings) sur les
 *    créneaux actifs uniquement (`cancelled_at IS NULL`, D4/D5).
 *  - Filtrage structurel par `event_users.user_id = $1` (isolation, AC4) ET
 *    `e.is_published = true` (brouillons masqués au membre, D10/AC6).
 *  - Aucun `Seq Scan` attendu : `idx_event_users_user_id` borne la lecture,
 *    `idx_slots_event_id` + `idx_bookings_user_id` pilotent les `LATERAL` (AC5).
 */
const GET_MY_EVENTS_SQL = `
SELECT
  e.id AS uuid,
  e.name,
  period.period_start AS start_date,
  period.period_end AS end_date,
  COALESCE(bc.booking_count, 0) AS my_booking_count,
  (period.period_end IS NOT NULL AND period.period_end > NOW()) AS is_upcoming,
  e.hour_type_id
FROM event_users eu
JOIN events e ON e.id = eu.event_id
LEFT JOIN LATERAL (
  SELECT MIN(s.start_time) AS period_start, MAX(s.end_time) AS period_end
  FROM slots s
  WHERE s.event_id = e.id AND s.cancelled_at IS NULL
) period ON TRUE
LEFT JOIN LATERAL (
  SELECT COUNT(b.id)::int AS booking_count
  FROM bookings b
  JOIN slots s ON s.id = b.slot_id
  WHERE b.user_id = $1 AND s.event_id = e.id AND s.cancelled_at IS NULL
) bc ON TRUE
WHERE eu.user_id = $1 AND e.is_published = true
ORDER BY period.period_start DESC NULLS LAST, e.name
`

/**
 * Créneaux à venir du membre (Story 1.8) : bookings sur slots dont
 * `start_time > NOW()`, tous chargés (borne naturelle ~15/an), annulés inclus
 * (clé #2 — signaler l'annulation) avec `status='cancelled'`. Index consommés :
 * `idx_bookings_user_id` borne la lecture des bookings du membre,
 * `idx_slots_event_id_start_time` (partiel, migration 035) couvre le tri.
 */
const GET_MY_UPCOMING_SLOTS_SQL = `
SELECT
  s.id AS slot_uuid,
  e.id AS event_uuid,
  e.name AS event_name,
  s.description,
  s.start_time,
  s.end_time,
  CASE WHEN s.cancelled_at IS NOT NULL THEN 'cancelled' ELSE 'active' END AS status
FROM bookings b
JOIN slots s ON s.id = b.slot_id
JOIN events e ON e.id = s.event_id
WHERE b.user_id = $1 AND s.start_time > NOW() AND e.is_published = true
ORDER BY s.start_time ASC
`

/**
 * Exercice de `GET /api/me/hours` (AD-9) : celui demandé, sinon la référence ;
 * `null` (aucune référence) signifie « depuis le début », pas « aucune
 * donnée » comme dans le tableau admin. Identifiant inconnu ⇒
 * `EXERCISE_NOT_FOUND`.
 */
function resolveMemberExercise(exerciseId: string | undefined): Promise<ExerciseRow | null> {
  return exerciseId ? exercisesService.getById(exerciseId) : exercisesService.findReference()
}

/**
 * Lignes de `GET /api/me/hours` : créneaux comptables du membre (absences
 * comprises) et ses heures déclarées de tout statut, lus dans `hour_lines`, du
 * plus récent au plus ancien. La trace d'administrateur (AD-8) se calcule ici,
 * en `IS DISTINCT FROM` (un auteur supprimé, `NULL`, compte comme « autre ») ;
 * aucune colonne d'auteur ne sort de la requête, ni le motif d'un ancien refus.
 */
const myHoursItemsSql = (filterSql: string): string => `
SELECT
  ah.source,
  ah.source_id,
  ah.hour_type_id,
  ah.event_id,
  ah.event_name,
  ah.start_time,
  ah.end_time,
  ah.duration_minutes,
  ah.is_absent,
  he.comment,
  ah.status,
  he.reviewed_at,
  CASE WHEN ah.status = 'rejected' THEN he.rejection_reason END AS rejection_reason,
  he.revision,
  CASE
    WHEN he.updated_at = he.created_at AND he.created_by IS DISTINCT FROM he.user_id THEN 'created'
    WHEN he.updated_at > he.created_at AND he.updated_by IS DISTINCT FROM he.user_id THEN 'modified'
  END AS changed_kind,
  he.updated_at AS changed_at
FROM hour_lines ah
LEFT JOIN hour_entries he ON ah.source = 'entry' AND he.id = ah.source_id
WHERE ah.user_id = $1${filterSql}
ORDER BY ah.start_time DESC, ah.source_id DESC
`

/** Ligne DB de `myHoursItemsSql`. Privée : seul `rowToMyHoursItem` la lit. */
interface MyHoursItemRow {
  source: 'booking' | 'entry'
  source_id: string
  hour_type_id: string
  event_id: string | null
  event_name: string | null
  start_time: Date
  end_time: Date
  duration_minutes: number
  is_absent: boolean
  comment: string | null
  status: HourEntryStatus
  reviewed_at: Date | null
  rejection_reason: string | null
  revision: number | null
  changed_kind: 'created' | 'modified' | null
  changed_at: Date | null
}

/**
 * Seul constructeur d'une ligne d'heures membre (AD-8) : champs choisis un à
 * un, jamais une ligne brute, pour qu'aucun auteur n'atteigne `/api/me/*`.
 */
function rowToMyHoursItem(row: MyHoursItemRow): MyHoursItem {
  if (row.source === 'entry') return rowToMyHoursEntry(row)
  return {
    source: 'booking',
    id: row.source_id,
    hourTypeId: row.hour_type_id,
    startTime: row.start_time.toISOString(),
    endTime: row.end_time.toISOString(),
    durationMinutes: row.duration_minutes,
    // Une réservation comptable a toujours un événement (vue 047).
    eventId: row.event_id!,
    eventName: row.event_name!,
    isAbsent: row.is_absent,
  }
}

function rowToMyHoursEntry(row: MyHoursItemRow): MyHoursEntryItem {
  return {
    source: 'entry',
    id: row.source_id,
    hourTypeId: row.hour_type_id,
    startTime: row.start_time.toISOString(),
    endTime: row.end_time.toISOString(),
    durationMinutes: row.duration_minutes,
    eventId: row.event_id,
    eventName: row.event_name,
    comment: row.comment,
    status: row.status,
    reviewedAt: row.reviewed_at?.toISOString() ?? null,
    rejectionReason: row.rejection_reason,
    revision: row.revision!,
    changedByAdmin:
      row.changed_kind && row.changed_at ? { at: row.changed_at.toISOString(), kind: row.changed_kind } : null,
  }
}

/**
 * Une heure déclarée du membre, lue comme une ligne de `GET /api/me/hours`
 * (même requête, même mapper, AD-8) : réponse des écritures de
 * `hour-entries.service`, jamais une ligne brute. Lue dans la transaction de
 * l'écriture.
 */
export async function getMyHoursEntry(client: PoolClient, userId: string, entryId: string): Promise<MyHoursEntryItem> {
  const result = await client.query<MyHoursItemRow>(
    myHoursItemsSql(" AND ah.source = 'entry' AND ah.source_id = $2"),
    [userId, entryId],
  )
  return rowToMyHoursEntry(result.rows[0])
}

/** Réponse de `GET /api/me/hours` avant le middleware camelCase (wire `MyHours`). */
export interface MyHoursResult extends HoursByType {
  exercise: ExerciseRow | null
  pending_totals: HoursByType['totals']
  validation_required: boolean
  items: MyHoursItem[]
  unvalidated_entries: MyHoursEntryItem[]
}

/**
 * Requête /me/available-slots (Story 1.8, AC4) : créneaux futurs LIBRES dans
 * les événements publiés où le membre est rattaché (`event_users`), n'ayant pas
 * déjà été réservés par le membre (`NOT EXISTS`), avec capacité restante > 0
 * (clé #4 : `s.booked_count` n'existe pas — calculée en sous-requête).
 *
 * Index consommés (gate perf AC9) : `idx_event_users_user_id` borne par membre,
 * `idx_slots_event_id_start_time` (partiel) couvre slots actifs triés, l'index
 * implicite `unique_booking(slot_id, user_id)` couvre la sous-requête NOT EXISTS.
 * `LIMIT 10` + `ORDER BY start_time ASC`. Borné par event_users(user_id).
 */
const GET_MY_AVAILABLE_SLOTS_SQL = `
SELECT
  s.id AS slot_uuid,
  e.id AS event_uuid,
  e.name AS event_name,
  s.description,
  s.start_time,
  s.end_time,
  (s.capacity - bc.cnt)::int AS available_spots
FROM slots s
JOIN events e ON s.event_id = e.id
JOIN event_users eu ON eu.event_id = e.id AND eu.user_id = $1
JOIN LATERAL (SELECT COUNT(*) AS cnt FROM bookings WHERE slot_id = s.id) bc ON TRUE
WHERE s.start_time > NOW()
  AND s.cancelled_at IS NULL
  AND e.is_published = true
  AND bc.cnt < s.capacity
  AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.slot_id = s.id AND b.user_id = $1)
ORDER BY s.start_time ASC
LIMIT 10
`

/**
 * Mappe une row DB {@link MySlotBookingRow} (snake_case, Date) en forme exposée
 * {@link MySlotBooking} (camelCase, ISO strings). Conversion explicite des dates
 * côté service pour verrouiller le type (comme `getMyEvents`) — la sérialisation
 * Express transformerait les `Date` en ISO via JSON.stringify, mais on l'explicite
 * pour la lisibilité et le typage strict (aucun `any`).
 */
function rowToMySlotBooking(row: MySlotBookingRow): MySlotBooking {
  return {
    slotUuid: row.slot_uuid,
    eventUuid: row.event_uuid,
    eventName: row.event_name,
    description: row.description,
    startTime: row.start_time.toISOString(),
    endTime: row.end_time.toISOString(),
    status: row.status,
  }
}

/**
 * Service exposant les données de l'espace membre (`/api/me/*`).
 * Reçoit un `userId` (UUID string positionné par `requireAuth`), retourne des
 * données — jamais de `Response` (pattern service).
 */
export const meService = {
  /**
   * Liste les événements publiés auxquels le membre est rattaché, avec leur
   * période dérivée (MIN/MAX des créneaux actifs) et le nombre de réservations
   * du membre sur des créneaux actifs.
   *
   * @param userId - UUID du membre courant (fourni par `requireAuth`).
   * @returns Tableau `MemberEvent[]` (vide, jamais `null`, si aucun rattachement).
   */
  async getMyEvents(userId: string): Promise<MemberEvent[]> {
    // Defense-in-depth : requireAuth garantit un UUID valide, mais le service
    // ne doit pas crasher sur une entrée vide (pas de requête inutile non plus).
    if (typeof userId !== 'string' || userId.trim() === '') {
      return []
    }

    const result = await query<MemberEventRow>(GET_MY_EVENTS_SQL, [userId])

    return result.rows.map((row) => ({
      uuid: row.uuid,
      name: row.name,
      // Normalisation ISO string : pg renvoie des Date pour TIMESTAMPTZ ; le
      // contrat JSON de l'API est une chaîne. Conversion explicite plutôt que
      // de compter sur la sérialisation Express (typage strict, aucun `any`).
      startDate: row.start_date ? row.start_date.toISOString() : null,
      endDate: row.end_date ? row.end_date.toISOString() : null,
      myBookingCount: row.my_booking_count,
      isUpcoming: row.is_upcoming,
      hourTypeId: row.hour_type_id,
    }))
  },
  /**
   * Créneaux à venir réservés par le membre (Story 1.8), annulés compris.
   *
   * @param userId - UUID du membre courant (fourni par `requireAuth`).
   */
  async getMySlots(userId: string): Promise<MySlotsResult> {
    const result = await query<MySlotBookingRow>(GET_MY_UPCOMING_SLOTS_SQL, [userId])
    return { upcoming: result.rows.map(rowToMySlotBooking) }
  },
  /**
   * Heures du membre sur un exercice (FR95, AD-4 / AD-5 / AD-8) : totaux par
   * type (un par type existant, zéros compris, absences exclues) et lignes
   * (créneaux comptables, absences comprises, et heures déclarées). Exercice
   * demandé, sinon la référence ; sans référence, tout depuis le début.
   *
   * Les heures en attente ont leurs propres totaux, jamais ajoutés aux heures
   * validées. `unvalidated_entries` : déclarations en attente ou refusées de
   * tous les exercices et hors exercice, sinon une heure refusée datée hors
   * exercice resterait invisible, donc impossible à corriger.
   *
   * @throws {NotFoundError} `EXERCISE_NOT_FOUND` si `exerciseId` est inconnu.
   */
  async getMyHours(actor: HoursActor, exerciseId?: string): Promise<MyHoursResult> {
    const { userId } = actor
    const exercise = await resolveMemberExercise(exerciseId)
    const exerciseFilter = exercise
      ? ` AND ${startsInExerciseSql('ah.start_time', '$2::date', '$3::date')}`
      : ''
    const params = exercise ? [userId, exercise.starts_on, exercise.ends_on] : [userId]
    const [byType, pending, items, unvalidated, validationRequired] = await Promise.all([
      getHoursByType(`ah.user_id = $1${exerciseFilter}`, params),
      getPendingHoursByType(`ah.user_id = $1${exerciseFilter}`, params),
      query<MyHoursItemRow>(myHoursItemsSql(exerciseFilter), params),
      query<MyHoursItemRow>(myHoursItemsSql(" AND ah.source = 'entry' AND ah.status <> 'validated'"), [userId]),
      needsValidation(actor),
    ])
    return {
      exercise,
      hour_types: byType.hour_types,
      totals: byType.totals,
      pending_totals: pending.totals,
      validation_required: validationRequired,
      items: items.rows.map(rowToMyHoursItem),
      unvalidated_entries: unvalidated.rows.map(rowToMyHoursEntry),
    }
  },
  /**
   * Liste les créneaux futurs libres dans les événements publiés où le membre
   * est rattaché, qu'il n'a pas déjà réservés (Story 1.8, AC4/AC6).
   *
   * Bornée par `event_users(user_id)` du membre (pas de scan cross-event
   * global), `LIMIT 10` triée `start_time ASC`. Slots annulés / events
   * brouillons / slots passés / slots déjà réservés par le membre exclus.
   *
   * @param userId - UUID du membre courant (fourni par `requireAuth`).
   * @returns Tableau `MyAvailableSlot[]` (vide, jamais `null`).
   */
  async getMyAvailableSlots(userId: string): Promise<MyAvailableSlot[]> {
    const result = await query<MyAvailableSlotRow>(GET_MY_AVAILABLE_SLOTS_SQL, [
      userId,
    ])
    return result.rows.map((row) => ({
      slotUuid: row.slot_uuid,
      eventUuid: row.event_uuid,
      eventName: row.event_name,
      description: row.description,
      startTime: row.start_time.toISOString(),
      endTime: row.end_time.toISOString(),
      availableSpots: row.available_spots,
    }))
  },
  /**
   * Récupère le profil complet du membre courant (lecture seule côté DB).
   *
   * @param userId - UUID du membre (fourni par `requireAuth`).
   * @returns La row `users` brute (snake_case), ou `null` si l'user n'existe pas.
   *          La conversion camelCase est assurée par `snakeToCamelMiddleware`.
   *
   * Justification GET : le payload de login (`auth.controller.ts`) omet
   * `phone`/`profession`/`informations` → `useAuth().user` ne peut pas pré-remplir
   * ces 3 champs (smoke CP4). Ce GET est l'unique source de vérité fraîche.
   */
  async getMyProfile(userId: string): Promise<MyProfileRow | null> {
    // Defense-in-depth : requireAuth garantit un UUID valide, mais le service
    // ne doit pas exécuter de requête sur une entrée vide.
    if (typeof userId !== 'string' || userId.trim() === '') {
      return null
    }
    const result = await query<MyProfileRow>(
      `SELECT id, email, first_name, last_name, profession, informations, phone, role, created_at
       FROM users WHERE id = $1`,
      [userId]
    )
    if (!result.rows[0]) return null
    return { ...result.rows[0], groups: await getVisibleGroupsOf(userId) }
  },

  /**
   * Met à jour les champs éditables du profil membre (first_name, last_name,
   * phone, profession, informations). Ne touche JAMAIS à `email` ni `role` :
   * le schéma Zod `patchMeProfileSchema` (appelé côté contrôleur) les a déjà
   * stripés, et ce service ne les référence pas (defense-in-depth).
   *
   * @param userId - UUID du membre (depuis `req.user.userId`, JAMAIS du body).
   * @param input  - Champs optionnels validés par `patchMeProfileSchema`.
   * @returns La row `users` mise à jour (snake_case), convertie côté réponse.
   * @throws {Error} 'Aucune donnée à mettre à jour' si l'input ne contient
   *                 aucun champ (le contrôleur traduit en 400).
   */
  async updateMyProfile(
    userId: string,
    input: UpdateMyProfileInput
  ): Promise<MyProfileRow> {
    const updates: string[] = []
    const values: (string | null | undefined)[] = []
    let paramCount = 1
    // UPDATE dynamique (pattern admin.controller.ts:344-396) SANS la branche
    // `role` et SANS effets de bord rôle. `userId` vient du token, pas du body.
    if (input.first_name !== undefined) {
      updates.push(`first_name = $${paramCount}`)
      values.push(input.first_name)
      paramCount++
    }
    if (input.last_name !== undefined) {
      updates.push(`last_name = $${paramCount}`)
      values.push(input.last_name || null)
      paramCount++
    }
    if (input.profession !== undefined) {
      updates.push(`profession = $${paramCount}`)
      values.push(input.profession || null)
      paramCount++
    }
    if (input.informations !== undefined) {
      updates.push(`informations = $${paramCount}`)
      values.push(input.informations || null)
      paramCount++
    }
    if (input.phone !== undefined) {
      updates.push(`phone = $${paramCount}`)
      values.push(input.phone)
      paramCount++
    }
    if (updates.length === 0) {
      throw new ValidationError('Aucune donnée à mettre à jour', ERROR_CODES.NO_FIELDS_TO_UPDATE)
    }
    values.push(userId)
    const result = await query<MyProfileRow>(
      `UPDATE users SET ${updates.join(', ')} WHERE id = $${paramCount}
       RETURNING id, email, first_name, last_name, profession, informations, phone, role, created_at, updated_at`,
      values
    )
    if (!result.rows[0]) {
      throw new NotFoundError('Utilisateur non trouvé', ERROR_CODES.USER_NOT_FOUND)
    }
    return { ...result.rows[0], groups: await getVisibleGroupsOf(userId) }
  },
}
