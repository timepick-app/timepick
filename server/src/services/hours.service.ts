import type { PoolClient } from 'pg'
import {
  ERROR_CODES,
  type AdminHoursEntryItem,
  type AdminHoursItem,
  type HourEntryStatus,
  type HoursImpactTarget,
  type HoursTotal,
  type DeclaredHourEntry,
  type HourEntriesSort,
} from '@timepick/shared'
import { query } from '../db'
import { NotFoundError } from '../errors/NotFoundError'
import { orgDateTimeTextSql, startsInExerciseSql } from '../utils/orgTimezone'
import * as exercisesService from './exercises.service'
import type { ExerciseRow } from './exercises.service'
import * as hourTypesService from './hour-types.service'
import type { HourTypeRow } from './hour-types.service'
import type { HourEntriesQuery } from '../validators/hour-validation.validator'

/**
 * Heures réalisées (heures & présences, AD-1 / AD-3 / AD-9 ; types d'heures,
 * AD-4 / AD-5).
 *
 * Toute somme d'heures lit la vue `accountable_hours` (réservations comptables
 * et heures déclarées validées, typées) : tableau, exports, impact de
 * suppression. Les listes et les totaux en attente lisent `hour_lines`, qui
 * porte tous les statuts. Seul le reclassement, qui ne concerne que les
 * réservations, lit `accountable_bookings`. Leurs filtres ne se réécrivent
 * jamais ici. Une ligne appartient à l'exercice où elle commence, en heure de
 * l'organisation (`startsInExerciseSql`). Unité canonique : la minute entière ;
 * `hours` en dérive, `ROUND(minutes / 60.0, 2)`. Jamais de somme inter-types
 * (AD-5).
 */

/** Total d'un type, en snake_case : le middleware produit le wire `HoursTypeTotal`. */
interface HoursTypeTotalDbRow {
  hour_type_id: string
  total: HoursTotal
}

/**
 * Ligne DB (snake_case) ; le middleware global produit le wire `MemberHoursRow`
 * (`HoursTable` pour la réponse entière). `totals` sort déjà imbriqué du SQL.
 */
export interface MemberHoursDbRow {
  user_id: string
  first_name: string
  last_name: string | null
  realized_slots: number
  totals: HoursTypeTotalDbRow[]
  absences: number
}

export interface HoursTableResult {
  exercise: ExerciseRow | null
  hour_types: HourTypeRow[]
  rows: MemberHoursDbRow[]
}

/**
 * Expression SQL d'un `HoursTotal` (AD-3) à partir d'un nombre de minutes,
 * typiquement une somme de `duration_minutes` absences exclues :
 * `{ minutes, hours }`, `hours = ROUND(minutes / 60.0, 2)`, 0 quand rien ne
 * compte (`NULL`). Seule écriture de la règle : le tableau, la synthèse
 * exportée, l'impact et Mes heures produisent ainsi le même total (NFR-HD1).
 *
 * Dans `json_build_object`, `minutes` (entier) et `hours` (`numeric` à deux
 * décimales) deviennent des nombres JSON.
 */
export function hoursTotalSql(minutesExpr: string): string {
  const minutes = `COALESCE(${minutesExpr}, 0)`
  return `json_build_object('minutes', ${minutes}, 'hours', ROUND(${minutes} / 60.0, 2))`
}

/**
 * Une ligne par utilisateur — membre ou administrateur — ayant au moins une
 * ligne de `accountable_hours` dans l'exercice : réservation comptable
 * (absences comprises : celui qui n'a que des absences sort à 0 h) ou heure
 * déclarée (FR101). `totals` : un élément par type existant, zéros compris,
 * dans l'ordre `position, created_at` (AD-5) — même règle que
 * `hoursByTypeSql`, ici par membre ; le test NFR-HD1 garde les deux égales.
 *
 * Les bornes de l'exercice arrivent en paramètres `DATE` : la condition reste
 * sargable dans les deux branches de la vue (`slots.start_time`,
 * `hour_entries.start_time`, NFR-HP3). Exportée pour que ce test mesure le
 * plan de cette requête-ci. Construite à l'appel : les bornes dépendent du
 * fuseau courant de l'organisation.
 *
 * Types : `COUNT` rend `bigint`, livré en chaîne par le pilote `pg` ; `::int`
 * le livre en nombre.
 */
export const memberHoursSql = (): string => `
WITH h AS (
  SELECT
    ah.user_id,
    ah.hour_type_id,
    SUM(ah.duration_minutes) FILTER (WHERE NOT ah.is_absent) AS minutes,
    COUNT(*) FILTER (WHERE ah.source = 'booking' AND NOT ah.is_absent) AS realized_slots,
    COUNT(*) FILTER (WHERE ah.is_absent) AS absences
  FROM accountable_hours ah
  WHERE ${startsInExerciseSql('ah.start_time', '$1::date', '$2::date')}
  GROUP BY ah.user_id, ah.hour_type_id
)
SELECT
  u.id AS user_id,
  u.first_name,
  u.last_name,
  COALESCE(SUM(h.realized_slots), 0)::int AS realized_slots,
  json_agg(
    json_build_object('hour_type_id', t.id, 'total', ${hoursTotalSql('h.minutes')})
    ORDER BY t.position, t.created_at
  ) AS totals,
  COALESCE(SUM(h.absences), 0)::int AS absences
FROM users u
CROSS JOIN hour_types t
LEFT JOIN h ON h.user_id = u.id AND h.hour_type_id = t.id
WHERE u.id IN (SELECT user_id FROM h)
GROUP BY u.id
ORDER BY u.last_name ASC NULLS LAST, u.first_name ASC, u.id ASC
`

/**
 * Détail : une ligne par ligne de `accountable_hours` de l'exercice —
 * réservation comptable (absences comprises) ou heure déclarée —, dans l'ordre
 * du tableau puis par début. Mêmes bornes et même vue que `memberHoursSql` :
 * pour chaque type, la somme des minutes des lignes non absentes d'un membre
 * égale sa ligne de synthèse (NFR-HD1). Le commentaire, absent de la vue, est
 * lu sur l'heure déclarée elle-même (aucune somme n'en dépend).
 *
 * Début et fin sortent déjà formatés en heure de l'organisation (AD-8) ; la
 * durée en heures suit la règle de `HoursTotal`, `ROUND(minutes / 60.0, 2)`,
 * livrée en nombre (`float8`) plutôt qu'en chaîne `numeric`. Ni e-mail ni
 * auteur (AD-8).
 */
const detailHoursSql = (): string => `
SELECT
  u.first_name,
  u.last_name,
  ah.source,
  t.name AS hour_type_name,
  ah.event_name,
  ${orgDateTimeTextSql('ah.start_time')} AS starts_at,
  ${orgDateTimeTextSql('ah.end_time')} AS ends_at,
  ah.duration_minutes,
  ROUND(ah.duration_minutes / 60.0, 2)::float8 AS duration_hours,
  ah.is_absent,
  he.comment
FROM accountable_hours ah
JOIN users u ON u.id = ah.user_id
JOIN hour_types t ON t.id = ah.hour_type_id
LEFT JOIN hour_entries he ON ah.source = 'entry' AND he.id = ah.source_id
WHERE ${startsInExerciseSql('ah.start_time', '$1::date', '$2::date')}
ORDER BY u.last_name ASC NULLS LAST, u.first_name ASC, u.id ASC, ah.start_time ASC, ah.source ASC, ah.source_id ASC
`

/** Ligne DB du détail (`detailHoursSql`). */
export interface DetailHoursDbRow {
  first_name: string
  last_name: string | null
  source: 'booking' | 'entry'
  hour_type_name: string
  /** `null` : heure déclarée sans événement (ou événement supprimé). */
  event_name: string | null
  /** `JJ/MM/AAAA HH:MM`, heure de l'organisation. */
  starts_at: string
  ends_at: string
  duration_minutes: number
  duration_hours: number
  /** Toujours faux pour une heure déclarée. */
  is_absent: boolean
  /** `null` pour une réservation. */
  comment: string | null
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

/** Détail d'un exercice : réservations comptables et heures déclarées. */
export async function getDetailHours(exercise: ExerciseRow): Promise<DetailHoursDbRow[]> {
  const result = await query<DetailHoursDbRow>(detailHoursSql(), [exercise.starts_on, exercise.ends_on])
  return result.rows
}

/**
 * Tableau des heures d'un exercice, avec la liste des types (AD-5) :
 * `{ exercise: null, hour_types, rows: [] }` quand aucun exercice n'est
 * résolu (pas de référence). Types et totaux sont deux lectures : un type
 * créé ou supprimé entre elles fait différer `hour_types` et `totals` ; les
 * consommateurs rapprochent donc les totaux par `hour_type_id`, jamais par
 * position.
 */
export async function getHoursTable(exerciseId?: string): Promise<HoursTableResult> {
  const exercise = await resolveExercise(exerciseId)
  if (!exercise) return { exercise: null, hour_types: await hourTypesService.listTypes(), rows: [] }
  const [hourTypes, rows] = await Promise.all([
    hourTypesService.listTypes(),
    getMemberHours(exercise),
  ])
  return { exercise, hour_types: hourTypes, rows }
}

/** Nombre de déclarations en attente, hors exercice comprises. */
export async function countPendingHourEntries(): Promise<number> {
  const { rows } = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM hour_entries WHERE status = 'pending'`,
  )
  return rows[0].count
}

/**
 * Ligne de `hoursByTypeSql` : un type d'heures, son total (absences exclues)
 * et le nombre de lignes non absentes comptées, par origine.
 */
interface TypeTotalsDbRow extends HourTypeRow {
  total: HoursTotal
  bookings: number
  entries: number
}

/** Totaux par type (AD-5), en snake_case : le middleware produit `HourType[]` et `HoursTypeTotal[]`. */
export interface HoursByType {
  hour_types: HourTypeRow[]
  totals: Array<{ hour_type_id: string; total: HoursTotal }>
}

/**
 * Totaux par type d'heures sur `accountable_hours` (AD-4 / AD-5) : une ligne
 * par type EXISTANT, zéros compris, dans l'ordre `position, created_at`. Seule
 * écriture de la règle « un élément par type » : l'impact de suppression et
 * `/api/me/hours` la partagent. `filterSql` restreint les lignes de la vue
 * (alias `ah`) ; il est écrit par l'appelant avec des paramètres liés, jamais
 * avec une valeur de la requête. `view` : `hour_lines` pour un autre statut que
 * « validée », filtré par l'appelant.
 *
 * Exportée pour que le test NFR-HP3 mesure le plan de cette requête-ci.
 */
export const hoursByTypeSql = (filterSql: string, view: 'accountable_hours' | 'hour_lines' = 'accountable_hours'): string => `
SELECT
  t.id,
  t.name,
  t.code,
  t.color,
  t.is_default,
  ${hoursTotalSql('SUM(h.duration_minutes) FILTER (WHERE NOT h.is_absent)')} AS total,
  COUNT(*) FILTER (WHERE h.source = 'booking' AND NOT h.is_absent)::int AS bookings,
  COUNT(*) FILTER (WHERE h.source = 'entry')::int AS entries
FROM hour_types t
LEFT JOIN (SELECT ah.hour_type_id, ah.source, ah.duration_minutes, ah.is_absent FROM ${view} ah WHERE ${filterSql}) h
  ON h.hour_type_id = t.id
GROUP BY t.id
ORDER BY t.position, t.created_at
`

/** Exécute `hoursByTypeSql` ; renvoie aussi les comptes par origine, tous types réunis. */
export async function getHoursByType(
  filterSql: string,
  params: unknown[],
  view?: 'hour_lines',
): Promise<HoursByType & { bookings: number; entries: number }> {
  const { rows } = await query<TypeTotalsDbRow>(hoursByTypeSql(filterSql, view), params)
  return {
    hour_types: rows.map(({ id, name, code, color, is_default }) => ({ id, name, code, color, is_default })),
    totals: rows.map(({ id, total }) => ({ hour_type_id: id, total })),
    bookings: rows.reduce((sum, row) => sum + row.bookings, 0),
    entries: rows.reduce((sum, row) => sum + row.entries, 0),
  }
}

/** Totaux par type des heures en attente de validation, mêmes lignes et même ordre que `getHoursByType`. */
export const getPendingHoursByType = (filterSql: string, params: unknown[]) =>
  getHoursByType(`ah.status = 'pending' AND ${filterSql}`, params, 'hour_lines')

/**
 * Filtre de la vue par cible de l'impact. Littéraux fixes : rien n'y vient de
 * la requête. Membres : réservations ET heures déclarées (supprimées avec le
 * compte) ; événements et créneaux : réservations seulement, les heures
 * déclarées rattachées étant conservées (FR78 amendé).
 */
const IMPACT_FILTER: Record<HoursImpactTarget, string> = {
  userIds: 'ah.user_id = ANY($1::uuid[])',
  eventIds: "ah.source = 'booking' AND ah.event_id = ANY($1::uuid[])",
  slotIds: "ah.source = 'booking' AND ah.slot_id = ANY($1::uuid[])",
}

/**
 * Heures que la suppression des cibles ferait disparaître (FR78 amendé,
 * AD-4), par type, sans borne d'exercice : lignes non absentes de
 * `accountable_hours`, et leur nombre par origine. Les heures en attente d'un
 * membre sont données à part ; les refusées ne sont pas annoncées. Un
 * identifiant inconnu ne compte pour rien.
 */
export async function getHoursImpact(target: HoursImpactTarget, ids: string[]) {
  const [{ hour_types, totals, bookings, entries }, pending] = await Promise.all([
    getHoursByType(`NOT ah.is_absent AND ${IMPACT_FILTER[target]}`, [ids]),
    getPendingHoursByType(IMPACT_FILTER[target], [ids]),
  ])
  return { hour_types, realized: totals, bookings, entries, pending: pending.totals, pending_entries: pending.entries }
}

/** Cible d'un reclassement : un événement ou un créneau. */
export type ReclassificationTarget = { eventId: string } | { slotId: string }

/**
 * Heures réalisées que changer le type de la cible ferait passer d'un type à
 * l'autre (FR91, AD-2), tous exercices confondus : réservations comptables
 * non absentes. Un événement ne reclasse que ses créneaux sans type propre ;
 * un créneau, lui seul. Le type effectif reste écrit dans la seule vue : on
 * filtre ici les créneaux qui le suivent, sans réécrire le `COALESCE`.
 * Identifiant inconnu : 0 (un agrégat sans `GROUP BY` rend une ligne).
 */
export async function getReclassification(target: ReclassificationTarget): Promise<HoursTotal> {
  const result =
    'eventId' in target
      ? await query<{ total: HoursTotal }>(
          `SELECT ${hoursTotalSql('SUM(ab.duration_minutes)')} AS total
           FROM accountable_bookings ab
           JOIN slots s ON s.id = ab.slot_id
           WHERE NOT ab.is_absent AND ab.event_id = $1 AND s.hour_type_id IS NULL`,
          [target.eventId],
        )
      : await query<{ total: HoursTotal }>(
          `SELECT ${hoursTotalSql('SUM(ab.duration_minutes)')} AS total
           FROM accountable_bookings ab
           WHERE NOT ab.is_absent AND ab.slot_id = $1`,
          [target.slotId],
        )
  return result.rows[0].total
}

/**
 * Lignes d'heures vues par un administrateur : pour un membre, mêmes lignes et
 * même ordre que `GET /api/me/hours` (vue `hour_lines`, tous statuts), avec,
 * pour une heure déclarée, son dernier auteur et l'administrateur de la
 * dernière décision NOMMÉS (AD-8, réponse admin). Requête distincte de celle du
 * membre : aucune colonne d'auteur ne doit pouvoir sortir de `/api/me/*`.
 * Compte supprimé (`updated_by`, `reviewed_by` NULL) : nom `NULL`.
 */
const adminItemsSql = (filterSql: string, orderSql = 'ah.start_time DESC, ah.source_id DESC'): string => `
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
  he.revision,
  he.rejection_reason,
  he.reviewed_at,
  reviewer.first_name AS reviewer_first_name,
  reviewer.last_name AS reviewer_last_name,
  CASE WHEN he.updated_at > he.created_at THEN 'modified' ELSE 'created' END AS changed_kind,
  he.updated_at AS changed_at,
  author.first_name AS author_first_name,
  author.last_name AS author_last_name,
  m.id AS member_id,
  m.first_name AS member_first_name,
  m.last_name AS member_last_name
FROM hour_lines ah
JOIN users m ON m.id = ah.user_id
LEFT JOIN hour_entries he ON ah.source = 'entry' AND he.id = ah.source_id
LEFT JOIN users author ON author.id = he.updated_by
LEFT JOIN users reviewer ON reviewer.id = he.reviewed_by
WHERE ${filterSql}
ORDER BY ${orderSql}
`

interface AdminItemRow {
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
  /** `null` pour une réservation, comme les colonnes suivantes. */
  revision: number | null
  rejection_reason: string | null
  reviewed_at: Date | null
  reviewer_first_name: string | null
  reviewer_last_name: string | null
  changed_kind: 'created' | 'modified'
  changed_at: Date | null
  author_first_name: string | null
  author_last_name: string | null
  member_id: string
  member_first_name: string
  member_last_name: string | null
}

function rowToAdminHoursItem(row: AdminItemRow): AdminHoursItem {
  if (row.source === 'entry') return rowToAdminHoursEntry(row)
  return {
    source: 'booking',
    id: row.source_id,
    hourTypeId: row.hour_type_id,
    startTime: row.start_time.toISOString(),
    endTime: row.end_time.toISOString(),
    durationMinutes: row.duration_minutes,
    eventId: row.event_id!,
    eventName: row.event_name!,
    isAbsent: row.is_absent,
  }
}

function rowToAdminHoursEntry(row: AdminItemRow): AdminHoursEntryItem {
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
    revision: row.revision!,
    rejectionReason: row.rejection_reason,
    review: row.reviewed_at && {
      at: row.reviewed_at.toISOString(),
      by:
        row.reviewer_first_name === null
          ? null
          : { firstName: row.reviewer_first_name, lastName: row.reviewer_last_name },
    },
    lastChange: {
      kind: row.changed_kind,
      at: row.changed_at!.toISOString(),
      by: row.author_first_name === null ? null : { firstName: row.author_first_name, lastName: row.author_last_name },
    },
  }
}

/** Membre inconnu (ou supprimé) d'une route `/api/admin/users/:id/*` : 404 `USER_NOT_FOUND`. */
export function memberNotFound(): NotFoundError {
  return new NotFoundError("Ce compte n'existe plus : il a été supprimé entre-temps.", ERROR_CODES.USER_NOT_FOUND)
}

export async function assertMemberExists(userId: string): Promise<void> {
  const result = await query('SELECT 1 FROM users WHERE id = $1', [userId])
  if (result.rowCount === 0) throw memberNotFound()
}

/**
 * Heures d'un membre (existant : vérifié par l'appelant, `assertMemberExists`) vues par un administrateur (FR99) : exercice résolu comme
 * `GET /api/me/hours` (référence par défaut, tout depuis le début sans
 * référence), totaux par type (même requête, NFR-HD1) et lignes nommant
 * l'auteur de la dernière modification. `unvalidated_elsewhere` : ses déclarations
 * en attente ou refusées datées hors de cet exercice ; sans elles, le panneau
 * laisserait croire que tout est traité, et un refus par erreur ne
 * pourrait plus être annulé quand l'heure n'appartient à aucun exercice.
 */
export async function getMemberHoursDetail(userId: string, exerciseId?: string) {
  const exercise = await resolveExercise(exerciseId)
  const exerciseFilter = exercise ? ` AND ${startsInExerciseSql('ah.start_time', '$2::date', '$3::date')}` : ''
  const params = exercise ? [userId, exercise.starts_on, exercise.ends_on] : [userId]
  const [byType, items, unvalidated] = await Promise.all([
    getHoursByType(`ah.user_id = $1${exerciseFilter}`, params),
    query<AdminItemRow>(adminItemsSql(`ah.user_id = $1${exerciseFilter}`), params),
    query<AdminItemRow>(adminItemsSql("ah.user_id = $1 AND ah.source = 'entry' AND ah.status <> 'validated'"), [userId]),
  ])
  const shown = new Set(items.rows.map((row) => row.source_id))
  return {
    exercise,
    hour_types: byType.hour_types,
    totals: byType.totals,
    items: items.rows.map(rowToAdminHoursItem),
    unvalidated_elsewhere: unvalidated.rows.filter((row) => !shown.has(row.source_id)).map(rowToAdminHoursEntry),
  }
}

/** Une heure déclarée, lue comme une ligne de `GET /api/admin/users/:id/hours` : réponse des écritures admin. */
export async function getAdminHoursEntry(client: PoolClient, userId: string, entryId: string): Promise<AdminHoursEntryItem> {
  const result = await client.query<AdminItemRow>(
    adminItemsSql("ah.user_id = $1 AND ah.source = 'entry' AND ah.source_id = $2"),
    [userId, entryId],
  )
  return rowToAdminHoursEntry(result.rows[0])
}

const rowToDeclaredHourEntry = (row: AdminItemRow): DeclaredHourEntry => ({
  ...rowToAdminHoursEntry(row),
  member: { id: row.member_id, firstName: row.member_first_name, lastName: row.member_last_name },
})

/** Une déclaration et son membre, dans son état actuel ; `null` si elle n'existe plus. */
export async function findHourEntry(entryId: string): Promise<DeclaredHourEntry | null> {
  const { rows } = await query<AdminItemRow>(adminItemsSql("ah.source = 'entry' AND ah.source_id = $1"), [entryId])
  return rows[0] ? rowToDeclaredHourEntry(rows[0]) : null
}

/** Nom complet, tel qu'affiché : sert à la recherche et au tri. */
const MEMBER_NAME_SQL = "concat_ws(' ', m.first_name, m.last_name)"
const HOUR_ENTRIES_SORT_SQL: Record<HourEntriesSort, string> = {
  startTime: 'ah.start_time',
  member: `LOWER(${MEMBER_NAME_SQL})`,
  durationMinutes: 'ah.duration_minutes',
}

/**
 * Une page de déclarations : tous les exercices et hors exercice, quel que soit
 * le réglage de validation, sinon des heures resteraient en attente sans que
 * personne ne les voie. À tri égal, la date départage dans le même sens.
 */
export async function listHourEntries({ status, search, sort, order, page, limit }: HourEntriesQuery): Promise<{
  hour_types: HourTypeRow[]
  total: number
  entries: DeclaredHourEntry[]
}> {
  const params: unknown[] = [status ?? null, `%${search.replace(/[\\%_]/g, '\\$&')}%`]
  const filter = `ah.source = 'entry' AND ($1::text[] IS NULL OR ah.status = ANY($1)) AND ${MEMBER_NAME_SQL} ILIKE $2`
  const direction = order === 'asc' ? 'ASC' : 'DESC'
  const orderBy = [HOUR_ENTRIES_SORT_SQL[sort], 'ah.start_time', 'ah.source_id'].map((column) => `${column} ${direction}`).join(', ')
  const [hourTypes, count, { rows }] = await Promise.all([
    hourTypesService.listTypes(),
    query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM hour_lines ah JOIN users m ON m.id = ah.user_id WHERE ${filter}`,
      params,
    ),
    query<AdminItemRow>(`${adminItemsSql(filter, orderBy)} LIMIT $3 OFFSET $4`, [...params, limit, (page - 1) * limit]),
  ])
  return {
    hour_types: hourTypes,
    total: count.rows[0].total,
    entries: rows.map(rowToDeclaredHourEntry),
  }
}
