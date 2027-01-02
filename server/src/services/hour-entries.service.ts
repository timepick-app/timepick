import {
  ERROR_CODES,
  type AdminHoursEntryItem,
  type HourEntriesValidationResult,
  type HourEntryConflict,
  type HourEntryRef,
  type HourEntryStatus,
  type LastHourEntry,
} from '@timepick/shared'
import type { PoolClient } from 'pg'
import { query, withTransaction } from '../db'
import { ConflictError } from '../errors/ConflictError'
import { HttpError } from '../errors/HttpError'
import { NotFoundError } from '../errors/NotFoundError'
import type { ParsedHourEntryInput } from '../validators/hour-entries.validator'
import { sendHourEntryReviewEmail } from './email.service'
import { lockValidationSetting, needsValidation } from './hour-validation.service'
import { getAdminHoursEntry } from './hours.service'
import { canManageHoursOf, type HoursActor } from './hoursPolicy'

/**
 * Heures déclarées (AD-3, AD-6). Seul écrivain de `hour_entries`, avec la
 * validation générale (`hour-validation.service`) et le remplacement d'un type
 * (`hour-types.service`).
 *
 * Le statut se décide ici selon l'auteur et le réglage de validation
 * (`needsValidation`), jamais d'après le client : en attente si l'auteur est un
 * membre et que le réglage est activé, validée d'office sinon.
 *
 * Une écriture = une transaction, contrôles dans l'ordre d'AD-6 : verrou du
 * réglage de validation puis du membre, fin passée, début dans les 10 ans,
 * événement rattachable, chevauchement, puis écriture avec l'auteur et le
 * statut. La réponse est relue dans la transaction par le lecteur de
 * l'appelant (AD-8) : `getMyHoursEntry` côté membre (sans auteur),
 * `getAdminHoursEntry` côté admin (auteur nommé) ; jamais une ligne brute.
 */

/** Relit une heure déclarée écrite, dans la transaction de l'écriture. */
export type HourEntryReader<T> = (client: PoolClient, userId: string, entryId: string) => Promise<T>

/** Refus `409 HOUR_ENTRY_OVERLAP`, avec l'heure en conflit pour le client (R7). */
export class HourEntryOverlapError extends ConflictError {
  declare readonly details: HourEntryConflict

  constructor(details: HourEntryConflict, operation: 'save' | 'validate') {
    const other = details.status === 'pending' ? 'une autre heure en attente de validation' : 'une heure déjà comptée'
    super(
      operation === 'save'
        ? `Ces horaires chevauchent ${other}. Modifiez la date ou les horaires.`
        : `Cette déclaration chevauche ${other} : elle n'a pas été validée. Corrigez l'une des deux, ou refusez celle qui est en trop.`,
      ERROR_CODES.HOUR_ENTRY_OVERLAP,
      details,
    )
  }
}

const STATUS_LABEL: Record<HourEntryStatus, string> = {
  pending: 'en attente de validation',
  validated: 'validée',
  rejected: 'refusée',
}

/**
 * Refus `409 HOUR_ENTRY_CHANGED` : l'heure n'est plus celle que son auteur avait sous les yeux. Le message dit son état ; l'écran dit ce qui n'a pas été enregistré.
 */
const hourEntryChanged = (status: HourEntryStatus): ConflictError =>
  new ConflictError(
    `Cette déclaration a été modifiée ou traitée entre-temps : elle est maintenant ${STATUS_LABEL[status]}.`,
    ERROR_CODES.HOUR_ENTRY_CHANGED,
  )

/** Refus `409 HOUR_ENTRY_ALREADY_REVIEWED` : l'heure est déjà dans l'état demandé. */
const hourEntryAlreadyReviewed = (status: HourEntryStatus): ConflictError =>
  new ConflictError(`Cette déclaration est déjà ${STATUS_LABEL[status]}.`, ERROR_CODES.HOUR_ENTRY_ALREADY_REVIEWED)

const userNotFound = (): NotFoundError =>
  new NotFoundError("Ce compte n'existe plus : les heures n'ont pas été enregistrées.", ERROR_CODES.USER_NOT_FOUND)

const ENTRY_GONE = {
  update:
    "Cette déclaration n'existe plus : elle a été supprimée entre-temps, votre modification n'a pas été enregistrée. Déclarez de nouveau ces heures si elles doivent compter.",
  delete: "Cette déclaration n'existe plus : elle avait déjà été supprimée, il n'y a rien d'autre à faire.",
  review: "Cette déclaration n'existe plus : elle a été supprimée entre-temps, il n'y a plus rien à valider ni à refuser.",
} as const

export type HourEntryOperation = keyof typeof ENTRY_GONE

/**
 * Heure déclarée inconnue, d'un autre membre ou d'identifiant mal formé : 404
 * `HOUR_ENTRY_NOT_FOUND` (jamais 403, on ne révèle pas la ligne d'un autre).
 */
export const hourEntryNotFound = (operation: HourEntryOperation): NotFoundError =>
  new NotFoundError(ENTRY_GONE[operation], ERROR_CODES.HOUR_ENTRY_NOT_FOUND)

/**
 * Heures déclarées et créneaux du membre qui chevauchent `[$2, $3[`, la
 * première par début. `$4` : heure déclarée modifiée, exclue du contrôle
 * (elle ne se chevauche pas elle-même) ; `NULL` en création. Une heure en
 * attente bloque la période, une heure refusée non.
 *
 * Exception déclarée à AD-1 de l'Epic 27 (« écrire ailleurs les filtres de la
 * vue est interdit ») — voir AD-6, étape 5, du spine des heures déclarées : ce
 * contrôle ne compte pas d'heures et inclut les créneaux en cours, que la vue
 * `accountable_bookings` exclut. Ses filtres (réservation non absente, créneau
 * non annulé et commencé, événement publié) ne vivent qu'ici.
 */
const OVERLAP_SQL = `
SELECT start_time, end_time, event_name, source, status FROM (
  SELECT he.start_time, he.end_time, e.name AS event_name, 'entry' AS source, he.status
    FROM hour_entries he
    LEFT JOIN events e ON e.id = he.event_id
   WHERE he.user_id = $1 AND he.start_time < $3 AND he.end_time > $2 AND he.id IS DISTINCT FROM $4::uuid
     AND he.status <> 'rejected'
  UNION ALL
  SELECT s.start_time, s.end_time, e.name AS event_name, 'booking' AS source, 'validated' AS status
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
  status: HourEntryConflict['status']
}

/** Ligne modifiée : exclue du chevauchement, son rattachement conservé s'il ne change pas. */
interface CurrentEntry {
  id: string
  eventId: string | null
}

/**
 * Première heure du membre, comptée ou en attente, qui chevauche `[start, end[`, ou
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
    status: row.status,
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
  if (conflict) throw new HourEntryOverlapError(conflict, 'save')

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
export async function hourEntryOwner(entryId: string, operation: HourEntryOperation): Promise<string> {
  const result = await query<{ user_id: string }>('SELECT user_id FROM hour_entries WHERE id = $1', [entryId])
  if (result.rowCount === 0) throw hourEntryNotFound(operation)
  return result.rows[0].user_id
}

/** Statut d'une heure créée ou modifiée par `actor`, sous le verrou du réglage. */
const statusAfterWrite = async (client: PoolClient, actor: HoursActor): Promise<'pending' | 'validated'> =>
  (await needsValidation(actor, client)) ? 'pending' : 'validated'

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
    await lockValidationSetting(client)
    await lockMember(client, targetUserId)

    await checkEntry(client, targetUserId, input)

    const status = await statusAfterWrite(client, actor)
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO hour_entries (user_id, hour_type_id, event_id, start_time, end_time, comment, created_by, updated_by, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8)
       RETURNING id`,
      [targetUserId, input.hourTypeId, input.eventId, input.startTime, input.endTime, input.comment, actor.userId, status],
    )
    return read(client, targetUserId, inserted.rows[0].id)
  })
}

/**
 * Modifie l'heure `entryId` de `targetUserId` au nom de `actor` (AD-6) : la
 * ligne n'est lue et écrite qu'avec `user_id = targetUserId`, elle ne se
 * compte pas dans son propre chevauchement. Une saisie identique à la ligne
 * n'écrit rien et ne contrôle rien : ni auteur, ni date, ni statut ne changent
 * (un administrateur qui enregistre sans modifier ne laisse pas « Modifiée par
 * un administrateur », un membre ne renvoie pas une heure refusée sans la
 * corriger).
 *
 * La dernière décision est effacée ; le motif d'un refus est gardé tant que
 * l'heure attend une nouvelle validation.
 *
 * `expectedRevision` : révision affichée par l'appelant ; l'heure a changé
 * depuis ⇒ 409 `HOUR_ENTRY_CHANGED`. Sauf si elle est déjà telle que demandée,
 * saisie et statut : premier envoi enregistré, réponse perdue, nouvel essai.
 *
 * Un administrateur qui corrige une heure refusée la valide : le membre en est
 * prévenu, comme d'une validation (`validateHourEntries`).
 */
export async function updateHourEntry<T>(
  actor: HoursActor,
  targetUserId: string,
  entryId: string,
  input: ParsedHourEntryInput,
  read: HourEntryReader<T>,
  expectedRevision: number,
): Promise<T> {
  if (!canManageHoursOf(actor, targetUserId)) throw hourEntryNotFound('update')
  const { item, restored } = await withTransaction(async (client) => {
    await lockValidationSetting(client)
    await lockMember(client, targetUserId)
    const fields = [input.hourTypeId, input.eventId, input.startTime, input.endTime, input.comment]
    const locked = await client.query<{
      event_id: string | null
      status: HourEntryStatus
      revision: number
      unchanged: boolean
    }>(
      `SELECT event_id, status, revision,
              (hour_type_id, event_id, start_time, end_time, comment)
                IS NOT DISTINCT FROM ($3::uuid, $4::uuid, $5::timestamptz, $6::timestamptz, $7::text) AS unchanged
         FROM hour_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE`,
      [entryId, targetUserId, ...fields],
    )
    const current = locked.rows[0]
    if (!current) throw hourEntryNotFound('update')
    const status = await statusAfterWrite(client, actor)
    const alreadySaved = current.unchanged && current.status === status
    if (expectedRevision !== current.revision && !alreadySaved) throw hourEntryChanged(current.status)
    if (current.unchanged) return { item: await read(client, targetUserId, entryId), restored: false }

    await checkEntry(client, targetUserId, input, { id: entryId, eventId: current.event_id })

    await client.query(
      `UPDATE hour_entries
          SET hour_type_id = $3, event_id = $4, start_time = $5, end_time = $6, comment = $7,
              updated_by = $8, updated_at = NOW(),
              status = $9, reviewed_by = NULL, reviewed_at = NULL,
              rejection_reason = CASE WHEN $9 = 'pending' THEN rejection_reason END
        WHERE id = $1 AND user_id = $2`,
      [entryId, targetUserId, ...fields, actor.userId, status],
    )
    return {
      item: await read(client, targetUserId, entryId),
      restored: current.status === 'rejected' && status === 'validated' && actor.userId !== targetUserId,
    }
  })
  if (restored) void notifyReview({ id: entryId, ...input }, null)
  return item
}

/**
 * Applique une décision d'administrateur sur la révision affichée de l'heure,
 * en une transaction : verrou du réglage, du membre, puis de la ligne, et tous
 * les contrôles avant l'écriture. Ni `updated_by` ni `updated_at` ne changent :
 * le membre ne doit pas lire « Modifiée par un administrateur » sur une heure
 * que personne n'a modifiée.
 */
async function reviewHourEntry(
  actor: HoursActor,
  { id, revision }: HourEntryRef,
  decision: { status: 'validated' } | { status: 'rejected'; reason: string },
): Promise<{ item: AdminHoursEntryItem; restored: boolean }> {
  const owner = await hourEntryOwner(id, 'review')
  if (!canManageHoursOf(actor, owner)) throw hourEntryNotFound('review')
  return withTransaction(async (client) => {
    await lockValidationSetting(client)
    await lockMember(client, owner, () => hourEntryNotFound('review'))
    const locked = await client.query<{ start_time: Date; end_time: Date; status: HourEntryStatus; revision: number }>(
      'SELECT start_time, end_time, status, revision FROM hour_entries WHERE id = $1 FOR NO KEY UPDATE',
      [id],
    )
    const current = locked.rows[0]
    if (!current) throw hourEntryNotFound('review')
    if (current.status === decision.status) throw hourEntryAlreadyReviewed(current.status)
    if (current.revision !== revision) throw hourEntryChanged(current.status)
    if (decision.status === 'validated') {
      // Un chevauchement peut apparaître après la déclaration (présence
      // rétablie, heure refusée remplacée par une autre).
      const conflict = await findHourConflict(client, owner, current.start_time, current.end_time, id)
      if (conflict) throw new HourEntryOverlapError(conflict, 'validate')
    }

    await client.query(
      `UPDATE hour_entries
          SET status = $2, reviewed_by = $3, reviewed_at = NOW(), rejection_reason = $4
        WHERE id = $1`,
      [id, decision.status, actor.userId, decision.status === 'rejected' ? decision.reason : null],
    )
    return {
      item: await getAdminHoursEntry(client, owner, id),
      restored: current.status === 'rejected' && actor.userId !== owner,
    }
  })
}

/**
 * Valide des heures en attente ou refusées, une transaction par heure : un lot
 * en une seule exposerait à un interblocage entre deux administrateurs, et une
 * heure refusée par un contrôle ne doit pas bloquer les autres.
 *
 * Une heure refusée qui devient validée est annoncée au membre : son dernier
 * e-mail lui demandait de la corriger ou de la supprimer. Une heure en attente
 * validée, même corrigée après un refus, n'envoie rien ; ni la sienne, qu'un
 * administrateur valide lui-même.
 */
export async function validateHourEntries(
  actor: HoursActor,
  entries: HourEntryRef[],
): Promise<HourEntriesValidationResult> {
  const result: HourEntriesValidationResult = { validated: 0, failures: [] }
  for (const entry of entries) {
    try {
      const { item, restored } = await reviewHourEntry(actor, entry, { status: 'validated' })
      result.validated++
      if (restored) void notifyReview(item, null)
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      result.failures.push({
        id: entry.id,
        code: error.code,
        message: error.message,
        conflict: error instanceof HourEntryOverlapError ? error.details : null,
      })
    }
  }
  return result
}

/**
 * E-mail au membre, hors de la réponse : refus avec son motif, ou validation
 * après un refus (`reason` nul). Un échec est journalisé, jamais propagé, car la
 * décision est déjà enregistrée. Horaires et type viennent de l'heure décidée,
 * pas d'une relecture : le membre a pu la corriger depuis.
 */
async function notifyReview(
  item: { id: string; hourTypeId: string; startTime: string | Date; endTime: string | Date },
  reason: string | null,
): Promise<void> {
  const notSent = `[HourEntries] E-mail de ${reason === null ? 'validation après refus' : 'refus'} non envoyé :`
  try {
    const { rows } = await query<{ email: string; first_name: string; last_name: string | null; hour_type_name: string | null }>(
      `SELECT u.email, u.first_name, u.last_name,
              CASE WHEN (SELECT COUNT(*) FROM hour_types) > 1
                   THEN (SELECT name FROM hour_types WHERE id = $2) END AS hour_type_name
         FROM hour_entries he
         JOIN users u ON u.id = he.user_id
        WHERE he.id = $1`,
      [item.id, item.hourTypeId],
    )
    // Heure ou compte supprimé juste après la décision : plus rien à annoncer.
    if (!rows[0]) return
    const sent = await sendHourEntryReviewEmail({
      userEmail: rows[0].email,
      userFirstName: rows[0].first_name,
      userLastName: rows[0].last_name,
      startTime: new Date(item.startTime),
      endTime: new Date(item.endTime),
      hourTypeName: rows[0].hour_type_name,
      reason,
    })
    if (!sent) console.error(notSent, { entryId: item.id })
  } catch (error) {
    console.error(notSent, {
      entryId: item.id,
      error: error instanceof Error ? error.message : error,
    })
  }
}

/**
 * Refuse une heure en attente ou validée, avec son motif, puis prévient le
 * membre. L'e-mail ne part qu'après le COMMIT d'un refus réellement écrit : un
 * second refus de la même heure échoue avant, il n'y a jamais deux envois.
 */
export async function rejectHourEntry(
  actor: HoursActor,
  id: string,
  revision: number,
  reason: string,
): Promise<AdminHoursEntryItem> {
  const { item } = await reviewHourEntry(actor, { id, revision }, { status: 'rejected', reason })
  void notifyReview(item, reason)
  return item
}

/**
 * Supprime l'heure `entryId` de `targetUserId` (AD-6), sous le verrou du membre ;
 * aucune ligne ⇒ 404. `expectedRevision` : révision affichée ; l'heure a changé
 * depuis ⇒ 409 `HOUR_ENTRY_CHANGED`, on ne supprime pas une version jamais vue.
 */
export async function deleteHourEntry(
  actor: HoursActor,
  targetUserId: string,
  entryId: string,
  expectedRevision: number,
): Promise<void> {
  if (!canManageHoursOf(actor, targetUserId)) throw hourEntryNotFound('delete')
  await withTransaction(async (client) => {
    await lockValidationSetting(client)
    await lockMember(client, targetUserId)
    const locked = await client.query<{ status: HourEntryStatus; revision: number }>(
      'SELECT status, revision FROM hour_entries WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [entryId, targetUserId],
    )
    const current = locked.rows[0]
    if (!current) throw hourEntryNotFound('delete')
    if (expectedRevision !== current.revision) throw hourEntryChanged(current.status)
    await client.query('DELETE FROM hour_entries WHERE id = $1', [entryId])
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
