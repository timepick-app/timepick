import type { HoursImpact, HoursImpactTarget, HoursTotal } from '@timepick/shared'
import { query } from '../db'
import { orgDateTimeTextSql, startsInExerciseSql } from '../utils/orgTimezone'
import * as exercisesService from './exercises.service'
import type { ExerciseRow } from './exercises.service'

/**
 * Heures réalisées (heures & présences, AD-1 / AD-3 / AD-9).
 *
 * Toute lecture passe par la vue `accountable_bookings` : ses filtres (créneau
 * terminé, non annulé, événement publié) ne se réécrivent jamais ici. Un
 * créneau appartient à l'exercice où il commence, en heure de l'organisation
 * (`startsInExerciseSql`). Unité canonique : la minute entière ; `hours` en
 * dérive, `ROUND(minutes / 60.0, 2)`.
 */

/**
 * Ligne DB (snake_case) ; le middleware global produit le wire `MemberHoursRow`
 * (`HoursTable` pour la réponse entière). `realized` sort déjà imbriqué du SQL.
 */
export interface MemberHoursDbRow {
  user_id: string
  first_name: string
  last_name: string | null
  realized_slots: number
  realized: HoursTotal
  absences: number
}

export interface HoursTableResult {
  exercise: ExerciseRow | null
  rows: MemberHoursDbRow[]
}

/**
 * Expression SQL d'un `HoursTotal` (AD-3) à partir d'une somme de
 * `duration_minutes` : `{ minutes, hours }`, `hours = ROUND(minutes / 60.0, 2)`,
 * 0 quand aucune ligne ne compte. Seule écriture de la règle : le tableau, la
 * synthèse exportée et Mon agenda produisent ainsi le même total (NFR-HP1).
 *
 * Dans `json_build_object`, `minutes` (entier) et `hours` (`numeric` à deux
 * décimales) deviennent des nombres JSON.
 *
 * @param minutesSumExpr expression SQL agrégée, typiquement
 *   `SUM(ab.duration_minutes)` sur `accountable_bookings`, absences exclues.
 */
export function hoursTotalSql(minutesSumExpr: string): string {
  const minutes = `COALESCE(${minutesSumExpr}, 0)`
  return `json_build_object('minutes', ${minutes}, 'hours', ROUND(${minutes} / 60.0, 2))`
}

/**
 * Une ligne par utilisateur — membre ou administrateur — ayant au moins une
 * réservation comptable dans l'exercice, absences comprises : celui qui n'a
 * que des absences sort à 0 h. Les bornes de l'exercice arrivent en
 * paramètres `DATE` : la condition reste sargable sur `slots.start_time`
 * (NFR-HP3). `bookings` reste atteignable par index ; le planner la parcourt
 * pourtant en entier tant que c'est le moins coûteux (mesuré jusqu'à 43 000
 * réservations, ≈ 5 ms).
 * Exportée pour que le test NFR-HP3 mesure le plan de cette requête-ci, et
 * non d'une copie. Construite à l'appel : les bornes dépendent du fuseau
 * courant de l'organisation.
 *
 * Types : `COUNT` rend `bigint`, livré en chaîne par le pilote `pg` ; `::int`
 * le livre en nombre.
 */
export const memberHoursSql = (): string => `
SELECT
  u.id AS user_id,
  u.first_name,
  u.last_name,
  COUNT(*) FILTER (WHERE NOT ab.is_absent)::int AS realized_slots,
  ${hoursTotalSql('SUM(ab.duration_minutes) FILTER (WHERE NOT ab.is_absent)')} AS realized,
  COUNT(*) FILTER (WHERE ab.is_absent)::int AS absences
FROM accountable_bookings ab
JOIN users u ON u.id = ab.user_id
WHERE ${startsInExerciseSql('ab.start_time', '$1::date', '$2::date')}
GROUP BY u.id
ORDER BY u.last_name ASC NULLS LAST, u.first_name ASC, u.id ASC
`

/**
 * Détail : une ligne par réservation comptable de l'exercice, absences
 * comprises, dans l'ordre du tableau puis par début de créneau. Mêmes bornes
 * et même vue que `memberHoursSql` : la somme des minutes des lignes non
 * absentes d'un membre égale sa ligne de synthèse (NFR-HP1).
 *
 * Début et fin sortent déjà formatés en heure de l'organisation (AD-8) ; la
 * durée en heures suit la règle de `HoursTotal`, `ROUND(minutes / 60.0, 2)`,
 * livrée en nombre (`float8`) plutôt qu'en chaîne `numeric`.
 */
const bookingHoursSql = (): string => `
SELECT
  u.first_name,
  u.last_name,
  ab.event_name,
  ${orgDateTimeTextSql('ab.start_time')} AS starts_at,
  ${orgDateTimeTextSql('ab.end_time')} AS ends_at,
  ab.duration_minutes,
  ROUND(ab.duration_minutes / 60.0, 2)::float8 AS duration_hours,
  ab.is_absent
FROM accountable_bookings ab
JOIN users u ON u.id = ab.user_id
WHERE ${startsInExerciseSql('ab.start_time', '$1::date', '$2::date')}
ORDER BY u.last_name ASC NULLS LAST, u.first_name ASC, u.id ASC, ab.start_time ASC, ab.booking_id ASC
`

/** Ligne DB du détail par réservation (`bookingHoursSql`). */
export interface BookingHoursDbRow {
  first_name: string
  last_name: string | null
  event_name: string
  /** `JJ/MM/AAAA HH:MM`, heure de l'organisation. */
  starts_at: string
  ends_at: string
  duration_minutes: number
  duration_hours: number
  is_absent: boolean
}

/**
 * Exercice demandé, résolu côté serveur (AD-9) : `exerciseId` absent ⇒
 * exercice de référence, `null` s'il n'y en a aucune ; identifiant inconnu ⇒
 * `EXERCISE_NOT_FOUND`. Seule résolution du tableau comme des exports.
 */
export async function resolveExercise(exerciseId?: string): Promise<ExerciseRow | null> {
  return exerciseId ? exercisesService.getById(exerciseId) : exercisesService.findReference()
}

/** Synthèse par membre d'un exercice : la requête du tableau. */
export async function getMemberHours(exercise: ExerciseRow): Promise<MemberHoursDbRow[]> {
  const result = await query<MemberHoursDbRow>(memberHoursSql(), [exercise.starts_on, exercise.ends_on])
  return result.rows
}

/** Détail par réservation comptable d'un exercice. */
export async function getBookingHours(exercise: ExerciseRow): Promise<BookingHoursDbRow[]> {
  const result = await query<BookingHoursDbRow>(bookingHoursSql(), [exercise.starts_on, exercise.ends_on])
  return result.rows
}

/**
 * Tableau des heures d'un exercice : `{ exercise: null, rows: [] }` quand
 * aucun exercice n'est résolu (pas de référence).
 */
export async function getHoursTable(exerciseId?: string): Promise<HoursTableResult> {
  const exercise = await resolveExercise(exerciseId)
  if (!exercise) return { exercise: null, rows: [] }
  return { exercise, rows: await getMemberHours(exercise) }
}

/**
 * Colonne de la vue filtrée par chaque cible de l'impact. Littéraux fixes : le
 * nom de colonne interpolé ne vient jamais de la requête.
 */
const IMPACT_COLUMN: Record<HoursImpactTarget, string> = {
  userIds: 'user_id',
  eventIds: 'event_id',
  slotIds: 'slot_id',
}

/**
 * Heures réalisées que la suppression des cibles ferait disparaître (FR78,
 * AD-7) : réservations comptables non absentes, sans borne d'exercice, et
 * leur nombre. Même vue et même règle que le tableau : la somme des impacts de
 * membres distincts égale celle de leurs totaux depuis le début. Un
 * identifiant inconnu ne compte pour rien ; un agrégat sans `GROUP BY` rend
 * toujours une ligne, à 0 sans réservation.
 */
export async function getHoursImpact(target: HoursImpactTarget, ids: string[]): Promise<HoursImpact> {
  const result = await query<HoursImpact>(
    `SELECT ${hoursTotalSql('SUM(ab.duration_minutes)')} AS realized, COUNT(*)::int AS bookings
     FROM accountable_bookings ab
     WHERE NOT ab.is_absent AND ab.${IMPACT_COLUMN[target]} = ANY($1::uuid[])`,
    [ids],
  )
  return result.rows[0]
}
