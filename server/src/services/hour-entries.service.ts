import { ERROR_CODES, type HourEntryConflict, type LastHourEntry } from '@timepick/shared'
import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db'
import { ConflictError } from '../errors/ConflictError'
import { HttpError } from '../errors/HttpError'
import { NotFoundError } from '../errors/NotFoundError'
import type { ParsedHourEntryInput } from '../validators/hour-entries.validator'
import { canManageHoursOf, type HoursActor } from './hoursPolicy'

/**
 * Heures déclarées (AD-3, AD-6). Seul écrivain de `hour_entries`.
 *
 * Une écriture = une transaction, contrôles dans l'ordre d'AD-6 : verrou par
 * membre, fin passée, début dans les 10 ans, événement rattachable,
 * chevauchement, puis écriture avec l'auteur. La réponse est relue dans la
 * transaction par le lecteur de l'appelant (AD-8) : `getMyHoursEntry` côté
 * membre (sans auteur), `getAdminHoursEntry` côté admin (auteur nommé) ;
 * jamais une ligne brute.
 */

/** Relit une heure déclarée écrite, dans la transaction de l'écriture. */
export type HourEntryReader<T> = (client: PoolClient, userId: string, entryId: string) => Promise<T>

/** Refus `409 HOUR_ENTRY_OVERLAP`, avec l'heure en conflit pour le client (R7). */
export class HourEntryOverlapError extends ConflictError {
  declare readonly details: HourEntryConflict

  constructor(details: HourEntryConflict) {
    super('Ces horaires chevauchent une heure déjà comptée. Modifiez le début ou la fin.', ERROR_CODES.HOUR_ENTRY_OVERLAP, details)
  }
}

const userNotFound = (): NotFoundError =>
  new NotFoundError("Ce compte n'existe plus : les heures n'ont pas été enregistrées.", ERROR_CODES.USER_NOT_FOUND)

const ENTRY_GONE = {
  update:
    "Cette déclaration n'existe plus : elle a été supprimée entre-temps, votre modification n'a pas été enregistrée. Déclarez de nouveau ces heures si elles doivent compter.",
  delete: "Cette déclaration n'existe plus : elle avait déjà été supprimée, il n'y a rien d'autre à faire.",
} as const

/**
 * Heure déclarée inconnue, d'un autre membre ou d'identifiant mal formé : 404
 * `HOUR_ENTRY_NOT_FOUND` (jamais 403, on ne révèle pas la ligne d'un autre).
 */
export const hourEntryNotFound = (operation: keyof typeof ENTRY_GONE): NotFoundError =>
  new NotFoundError(ENTRY_GONE[operation], ERROR_CODES.HOUR_ENTRY_NOT_FOUND)

/**
 * Heures déclarées et créneaux du membre qui chevauchent `[$2, $3[`, la
 * première par début. `$4` : heure déclarée modifiée, exclue du contrôle
 * (elle ne se chevauche pas elle-même) ; `NULL` en création.
 *
 * Exception déclarée à AD-1 de l'Epic 27 (« écrire ailleurs les filtres de la
 * vue est interdit ») — voir AD-6, étape 5, du spine des heures déclarées : ce
 * contrôle ne compte pas d'heures et inclut les créneaux en cours, que la vue
 * `accountable_bookings` exclut. Ses filtres (réservation non absente, créneau
 * non annulé et commencé, événement publié) ne vivent qu'ici.
 */
const OVERLAP_SQL = `
SELECT start_time, end_time, event_name, source FROM (
  SELECT he.start_time, he.end_time, e.name AS event_name, 'entry' AS source
    FROM hour_entries he
    LEFT JOIN events e ON e.id = he.event_id
   WHERE he.user_id = $1 AND he.start_time < $3 AND he.end_time > $2 AND he.id IS DISTINCT FROM $4::uuid
  UNION ALL
  SELECT s.start_time, s.end_time, e.name AS event_name, 'booking' AS source
    FROM bookings b
    JOIN slots s ON s.id = b.slot_id
    JOIN events e ON e.id = s.event_id
   WHERE b.user_id = $1
     AND NOT b.is_absent
     AND s.cancelled_at IS NULL
     AND e.is_published
     AND s.start_time < NOW()
     AND s.start_time < $3 AND s.end_time > $2
) conflicts
ORDER BY start_time
LIMIT 1
`

interface ConflictRow {
  start_time: Date
  end_time: Date
  event_name: string | null
  source: 'booking' | 'entry'
}

/** Ligne modifiée : exclue du chevauchement, son rattachement conservé s'il ne change pas. */
interface CurrentEntry {
  id: string
  eventId: string | null
}

/**
 * Première heure déjà comptée du membre qui chevauche `[start, end[`, ou
 * `null`. Partagé avec l'inscription par un administrateur sur un créneau
 * commencé : une même heure n'est jamais comptée deux fois. Sous `lockMember`.
 */
export async function findHourConflict(
  client: PoolClient,
  userId: string,
  start: Date,
  end: Date,
  excludedEntryId: string | null = null,
): Promise<HourEntryConflict | null> {
  const conflict = await client.query<ConflictRow>(OVERLAP_SQL, [userId, start, end, excludedEntryId])
  const row = conflict.rows[0]
  if (!row) return null
  return {
    startTime: row.start_time.toISOString(),
    endTime: row.end_time.toISOString(),
    eventName: row.event_name,
    source: row.source,
  }
}

/** Contrôles 3 à 5 d'AD-6 sur une saisie, dans la transaction de l'écriture. */
async function checkEntry(
  client: PoolClient,
  target: string,
  input: ParsedHourEntryInput,
  current: CurrentEntry | null = null,
): Promise<void> {
  const bounds = await client.query<{ ended: boolean; recent: boolean }>(
    `SELECT $2::timestamptz <= NOW() AS ended, $1::timestamptz >= NOW() - INTERVAL '10 years' AS recent`,
    [input.startTime, input.endTime],
  )
  if (!bounds.rows[0].ended) {
    throw new HttpError(
      422,
      "La fin de ces heures n'est pas encore passée : on ne déclare que des heures faites. Modifiez la fin.",
      ERROR_CODES.HOUR_ENTRY_NOT_ENDED,
    )
  }
  if (!bounds.rows[0].recent) {
    throw new HttpError(422, 'Cette date remonte à plus de 10 ans : vérifiez l’année saisie.', ERROR_CODES.HOUR_ENTRY_TOO_OLD)
  }

  // Rattachement inchangé en modification : conservé même si l'événement a été
  // dépublié ou le membre désinvité depuis (AD-6, étape 4).
  if (input.eventId !== null && input.eventId !== current?.eventId) {
    const attachable = await client.query(
      `SELECT 1 FROM events e
         JOIN event_users eu ON eu.event_id = e.id AND eu.user_id = $2
        WHERE e.id = $1 AND e.is_published`,
      [input.eventId, target],
    )
    if (attachable.rowCount === 0) {
      throw new HttpError(
        422,
        'Cet événement ne peut pas recevoir ces heures : il n’est plus publié, ou l’invitation a été retirée. Choisissez un autre événement, ou « Aucun événement ».',
        ERROR_CODES.EVENT_NOT_ATTACHABLE,
      )
    }
  }

  const conflict = await findHourConflict(client, target, input.startTime, input.endTime, current?.id)
  if (conflict) throw new HourEntryOverlapError(conflict)

  // Lu ici plutôt que déduit de la clé étrangère : dans une transaction, la
  // violation l'abandonnerait. `FOR KEY SHARE` empêche sa suppression d'ici l'écriture.
  const type = await client.query('SELECT 1 FROM hour_types WHERE id = $1 FOR KEY SHARE', [input.hourTypeId])
  if (type.rowCount === 0) {
    throw new NotFoundError(
      "Ce type d'heures n'existe plus : il a été supprimé entre-temps. Choisissez un autre type, puis réessayez.",
      ERROR_CODES.HOUR_TYPE_NOT_FOUND,
    )
  }
}

/** Verrou par membre (AD-6, étape 1) : sérialise ses écritures concurrentes. */
export async function lockMember(client: PoolClient, targetUserId: string, notFound = userNotFound): Promise<void> {
  const user = await client.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [targetUserId])
  if (user.rowCount === 0) throw notFound()
}

/**
 * Route admin sur une heure (AD-6, étape 0) : le membre cible est le
 * propriétaire de la ligne, jamais un identifiant de l'URL. Aucune ligne ⇒ 404.
 */
export async function hourEntryOwner(entryId: string, operation: keyof typeof ENTRY_GONE): Promise<string> {
  const result = await query<{ user_id: string }>('SELECT user_id FROM hour_entries WHERE id = $1', [entryId])
  if (result.rowCount === 0) throw hourEntryNotFound(operation)
  return result.rows[0].user_id
}

/**
 * Déclare une heure pour `targetUserId` au nom de `actor` (le membre lui-même,
 * ou un administrateur). Refus d'autorisation ou membre inconnu ⇒ 404.
 */
export async function createHourEntry<T>(
  actor: HoursActor,
  targetUserId: string,
  input: ParsedHourEntryInput,
  read: HourEntryReader<T>,
): Promise<T> {
  if (!canManageHoursOf(actor, targetUserId)) throw userNotFound()
  return withTransaction(async (client) => {
    await lockMember(client, targetUserId)

    await checkEntry(client, targetUserId, input)

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO hour_entries (user_id, hour_type_id, event_id, start_time, end_time, comment, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
       RETURNING id`,
      [targetUserId, input.hourTypeId, input.eventId, input.startTime, input.endTime, input.comment, actor.userId],
    )
    return read(client, targetUserId, inserted.rows[0].id)
  })
}

/**
 * Modifie l'heure `entryId` de `targetUserId` au nom de `actor` (AD-6) : la
 * ligne n'est lue et écrite qu'avec `user_id = targetUserId`, elle ne se
 * compte pas dans son propre chevauchement. Une saisie identique à la ligne
 * n'écrit rien : ni auteur ni date ne changent (un administrateur qui
 * enregistre sans modifier ne laisse pas « Modifiée par un administrateur »).
 */
export async function updateHourEntry<T>(
  actor: HoursActor,
  targetUserId: string,
  entryId: string,
  input: ParsedHourEntryInput,
  read: HourEntryReader<T>,
): Promise<T> {
  if (!canManageHoursOf(actor, targetUserId)) throw hourEntryNotFound('update')
  return withTransaction(async (client) => {
    await lockMember(client, targetUserId)
    const current = await client.query<{ event_id: string | null }>(
      'SELECT event_id FROM hour_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
      [entryId, targetUserId],
    )
    if (current.rowCount === 0) throw hourEntryNotFound('update')

    await checkEntry(client, targetUserId, input, { id: entryId, eventId: current.rows[0].event_id })

    await client.query(
      `UPDATE hour_entries
          SET hour_type_id = $3, event_id = $4, start_time = $5, end_time = $6, comment = $7,
              updated_by = $8, updated_at = NOW()
        WHERE id = $1 AND user_id = $2
          AND (hour_type_id, event_id, start_time, end_time, comment)
              IS DISTINCT FROM ($3::uuid, $4::uuid, $5::timestamptz, $6::timestamptz, $7::text)`,
      [entryId, targetUserId, input.hourTypeId, input.eventId, input.startTime, input.endTime, input.comment, actor.userId],
    )
    return read(client, targetUserId, entryId)
  })
}

/**
 * Supprime l'heure `entryId` de `targetUserId` (AD-6) : `DELETE … WHERE id AND
 * user_id`, sous le verrou du membre ; aucune ligne ⇒ 404.
 */
export async function deleteHourEntry(actor: HoursActor, targetUserId: string, entryId: string): Promise<void> {
  if (!canManageHoursOf(actor, targetUserId)) throw hourEntryNotFound('delete')
  await withTransaction(async (client) => {
    await lockMember(client, targetUserId)
    const deleted = await client.query('DELETE FROM hour_entries WHERE id = $1 AND user_id = $2 RETURNING id', [
      entryId,
      targetUserId,
    ])
    if (deleted.rowCount === 0) throw hourEntryNotFound('delete')
  })
}

/**
 * Type et durée de la dernière heure déclarée par le membre lui-même
 * (`created_by = user_id`) : une ressaisie par un administrateur ne change pas
 * ses valeurs par défaut. `null` s'il n'en a jamais déclaré.
 */
export async function getLastHourEntry(userId: string): Promise<LastHourEntry | null> {
  const result = await query<{ hour_type_id: string; duration_minutes: number }>(
    `SELECT hour_type_id,
            ROUND(EXTRACT(EPOCH FROM (end_time - start_time))::numeric / 60)::integer AS duration_minutes
       FROM hour_entries
      WHERE user_id = $1 AND created_by = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [userId],
  )
  const row = result.rows[0]
  return row ? { hourTypeId: row.hour_type_id, durationMinutes: row.duration_minutes } : null
}
