import { ERROR_CODES, type AdminBookingInput } from '@timepick/shared'
import { withTransaction } from '../db'
import { ConflictError } from '../errors/ConflictError'
import { NotFoundError } from '../errors/NotFoundError'
import { NotPublishedError } from '../errors/NotPublishedError'
import { formatSlotEmailDate, formatSlotEmailTime } from '../utils/slotEmailFormat'
import { bookingNotFound } from './attendance.service'
import { findHourConflict, lockMember } from './hour-entries.service'
import { reservationService } from './reservation.service'

/**
 * Inscription et retrait d'un membre par un administrateur, depuis le détail
 * d'un créneau. Seul module à écrire `bookings.admin_booked_at` et
 * `admin_booked_by`.
 *
 * Verrou du créneau d'abord, puis du membre : l'ordre commun aux écritures
 * concurrentes (réservation du membre, annulation du créneau, heures déclarées).
 * L'e-mail part après le COMMIT ; son échec est journalisé et ne défait rien.
 */

interface LockedSlot {
  id: string
  event_id: string
  start_time: Date
  end_time: Date
  description: string | null
  capacity: number
  cancelled_at: Date | null
  is_published: boolean
  started: boolean
  ended: boolean
}

const SLOT_COLUMNS = `s.id, s.event_id, s.start_time, s.end_time, s.description, s.capacity, s.cancelled_at,
              e.is_published, s.start_time <= NOW() AS started, s.end_time < NOW() AS ended`

/** Refus communs à l'inscription et au retrait. */
function assertSlotEditable(slot: LockedSlot): void {
  if (slot.cancelled_at !== null) {
    throw new ConflictError('Ce créneau est annulé : ses inscrits ne peuvent plus être modifiés.', ERROR_CODES.SLOT_CANCELLED)
  }
  if (!slot.is_published) {
    throw new NotPublishedError(
      "Cet événement est en brouillon : ses inscrits ne peuvent pas être modifiés. Publiez l'événement, puis réessayez.",
    )
  }
}

/** Date et horaires d'un créneau ou d'une heure, à l'heure de l'organisation. */
const rangeLabel = (start: Date, end: Date): string => `${formatSlotEmailDate(start, end)}, ${formatSlotEmailTime(start, end)}`

/**
 * Inscrit `userId` sur le créneau au nom de l'administrateur `authorId`.
 *
 * L'ouverture des inscriptions ne s'applique pas à l'administrateur. Un membre
 * non invité est ajouté aux invités dans la même transaction, sinon il ne
 * verrait pas l'événement ; aucune invitation ne part.
 *
 * Créneau commencé ou terminé : refusé s'il chevauche des heures déjà comptées
 * pour le membre, avec la règle des heures déclarées (`findHourConflict`). Le
 * verrou du membre sérialise ce contrôle avec une déclaration simultanée.
 */
export async function bookMember(slotId: string, input: AdminBookingInput, authorId: string): Promise<{ bookingId: string }> {
  const { bookingId, slot } = await withTransaction(async (client) => {
    const locked = await client.query<LockedSlot>(
      `SELECT ${SLOT_COLUMNS}
         FROM slots s
         JOIN events e ON e.id = s.event_id
        WHERE s.id = $1
          FOR UPDATE OF s`,
      [slotId],
    )
    const slot = locked.rows[0]
    if (!slot) throw slotNotFound()
    assertSlotEditable(slot)

    await lockMember(client, input.userId, memberGone)

    const state = await client.query<{ total: number; already: boolean }>(
      `SELECT COUNT(*)::int AS total, COALESCE(BOOL_OR(user_id = $2), false) AS already
         FROM bookings WHERE slot_id = $1`,
      [slotId, input.userId],
    )
    // Avant la capacité et le chevauchement : sur un créneau complet ou commencé,
    // sa propre réservation donnerait une autre raison, trompeuse.
    if (state.rows[0].already) {
      throw new ConflictError('Ce membre est déjà inscrit à ce créneau.', ERROR_CODES.ALREADY_BOOKED)
    }
    if (state.rows[0].total >= slot.capacity) {
      throw new ConflictError(
        "Ce créneau est désormais complet : personne n'a été inscrit.",
        ERROR_CODES.SLOT_FULL,
      )
    }

    if (slot.started) {
      const conflict = await findHourConflict(client, input.userId, slot.start_time, slot.end_time)
      if (conflict) {
        const what =
          conflict.source === 'booking'
            ? 'un autre créneau'
            : conflict.status === 'pending'
              ? 'des heures déclarées, en attente de validation,'
              : 'des heures déclarées'
        const where = conflict.eventName ? ` (${conflict.eventName})` : ''
        throw new ConflictError(
          `Ce membre a déjà ${what} au même moment${where} : ${rangeLabel(new Date(conflict.startTime), new Date(conflict.endTime))}. Il n'a pas été inscrit, pour ne pas compter ses heures deux fois.`,
          ERROR_CODES.HOUR_ENTRY_OVERLAP,
          conflict,
        )
      }
    }

    await client.query('INSERT INTO event_users (event_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
      slot.event_id,
      input.userId,
    ])
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bookings (slot_id, user_id, admin_booked_at, admin_booked_by)
       VALUES ($1, $2, NOW(), $3)
       RETURNING id`,
      [slotId, input.userId, authorId],
    )
    return { bookingId: inserted.rows[0].id, slot }
  })

  // Journalise lui-même ses échecs, ne rejette jamais.
  if (input.notify) void reservationService.sendConfirmationEmailAsync(bookingId, { ...slot }, input.userId)
  return { bookingId }
}

/**
 * Retire un inscrit. Refusé sur un créneau terminé : la réservation compte dans
 * les heures, l'absence se marque et garde une trace. Le membre reste invité.
 */
export async function removeBooking(bookingId: string, notify: boolean): Promise<{ bookingId: string }> {
  const removed = await withTransaction(async (client) => {
    // Le créneau est verrouillé, pas la réservation : une désinscription
    // simultanée du membre se lit au DELETE, qui ne trouve plus de ligne.
    const locked = await client.query<LockedSlot>(
      `SELECT ${SLOT_COLUMNS}
         FROM bookings b
         JOIN slots s ON s.id = b.slot_id
         JOIN events e ON e.id = s.event_id
        WHERE b.id = $1
          FOR UPDATE OF s`,
      [bookingId],
    )
    const slot = locked.rows[0]
    if (!slot) throw bookingNotFound()
    assertSlotEditable(slot)
    if (slot.ended) {
      throw new ConflictError(
        "Ce créneau est terminé : ses inscrits ne peuvent plus être retirés. Si la personne n'est pas venue, marquez-la absente.",
        ERROR_CODES.SLOT_PAST,
      )
    }
    const deleted = await client.query<{ slot_id: string; user_id: string }>(
      'DELETE FROM bookings WHERE id = $1 RETURNING slot_id, user_id',
      [bookingId],
    )
    if (!deleted.rows[0]) throw bookingNotFound()
    return deleted.rows[0]
  })

  if (notify) void reservationService.sendUnregistrationEmailAsync(removed.slot_id, removed.user_id)
  return { bookingId }
}

export const slotNotFound = (): NotFoundError =>
  new NotFoundError("Ce créneau n'existe plus. Rechargez la page pour voir la liste à jour.", ERROR_CODES.SLOT_NOT_FOUND)

const memberGone = (): NotFoundError =>
  new NotFoundError("Ce membre n'existe plus : personne n'a été inscrit. Rechargez la page.", ERROR_CODES.USER_NOT_FOUND)
