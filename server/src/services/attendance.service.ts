import { ERROR_CODES, type AttendanceResult } from '@timepick/shared'
import { withTransaction } from '../db'
import { ConflictError } from '../errors/ConflictError'
import { NotFoundError } from '../errors/NotFoundError'
import { orgSlotEmailDateSql, orgSlotEmailTimeSql } from '../utils/orgTimezone'
import { sendAttendanceEmail, type AttendanceEmailData } from './email.service'

/**
 * Présence des inscrits (heures & présences, AD-5). Seul module à écrire
 * `bookings.is_absent`, `attendance_changed_at` et `attendance_changed_by`.
 */

/** Phrase du code `BOOKING_NOT_ACCOUNTABLE`, fixée par le contrat partagé des codes d'erreur. */
const BOOKING_NOT_ACCOUNTABLE_MESSAGE =
  "Cette réservation ne compte pas dans les heures : son créneau n'est pas terminé, a été annulé, ou son événement n'est pas publié. Rechargez la page pour voir son état actuel."

/** Réservation inconnue ou supprimée entre-temps (affiché tel quel par le client). */
export const bookingNotFound = (): NotFoundError =>
  new NotFoundError(
    "Cette réservation n'existe plus : l'inscrit a peut-être été retiré entre-temps. Rechargez la page pour voir la liste à jour.",
    ERROR_CODES.BOOKING_NOT_FOUND,
  )

/**
 * Envoi de l'e-mail de présence, hors de la réponse : un échec est journalisé,
 * jamais propagé — il ne défait pas le marquage (déjà validé) et ne change pas
 * la réponse HTTP.
 */
function notifyAttendanceChange(bookingId: string, notice: AttendanceEmailData): void {
  const logFailure = (error?: unknown) =>
    console.error('[Attendance] E-mail de présence non envoyé :', {
      bookingId,
      absent: notice.absent,
      ...(error !== undefined && { error: error instanceof Error ? error.message : error }),
    })
  sendAttendanceEmail(notice)
    .then((sent) => {
      if (!sent) logFailure()
    })
    .catch(logFailure)
}

/**
 * Marque absent (`absent = true`) ou rétablit la présence d'un inscrit.
 *
 * L'écriture est UNE instruction, conditionnée par la vue `accountable_bookings`
 * (seule définition d'une réservation comptable) et par un changement d'état
 * effectif : un appel répété n'écrase ni l'auteur ni la date de la dernière
 * action.
 *
 * Quand cette instruction ne modifie aucune ligne, il faut dire pourquoi : déjà
 * dans l'état demandé (200, rien écrit) ou non comptable (409). La ligne est
 * verrouillée avant l'écriture : tant que le verrou est tenu, ni sa présence ni
 * son existence ne peuvent changer, donc l'état lu avant l'UPDATE explique son
 * résultat sans course avec un autre administrateur.
 *
 * Une réservation non comptable est refusée même si l'état demandé est déjà le
 * sien : la présence ne se pilote que sur une réservation qui compte.
 *
 * Le membre est informé par e-mail (AD-6) seulement quand une ligne a changé,
 * et seulement APRÈS le COMMIT : un e-mail n'annonce jamais un marquage que la
 * base n'a pas retenu. Sous concurrence, l'unique écriture donne l'unique
 * e-mail.
 *
 * @param authorId administrateur à l'origine de l'action (`req.user.userId`).
 */
export async function setAttendance(bookingId: string, absent: boolean, authorId: string): Promise<AttendanceResult> {
  const outcome = await withTransaction(async (client) => {
    // Destinataire et créneau de l'e-mail sont lus ICI, dans l'instantané du
    // contrôle « comptable » : une relecture après l'UPDATE pourrait ne plus
    // trouver la réservation dans la vue (créneau annulé entre-temps) et
    // défaire un marquage accepté. Dates formatées par PostgreSQL en heure de
    // l'organisation (AD-8). Seule la ligne `bookings` est verrouillée.
    const locked = await client.query<{
      is_absent: boolean
      accountable: boolean
      email: string
      first_name: string
      last_name: string | null
      event_name: string
      slot_date: string
      slot_time: string
    }>(
      `SELECT b.is_absent,
              EXISTS (SELECT 1 FROM accountable_bookings ab WHERE ab.booking_id = b.id) AS accountable,
              u.email, u.first_name, u.last_name, e.name AS event_name,
              ${orgSlotEmailDateSql('s.start_time', 's.end_time')} AS slot_date,
              ${orgSlotEmailTimeSql('s.start_time', 's.end_time')} AS slot_time
         FROM bookings b
         JOIN users u ON u.id = b.user_id
         JOIN slots s ON s.id = b.slot_id
         JOIN events e ON e.id = s.event_id
        WHERE b.id = $1
          FOR UPDATE OF b`,
      [bookingId],
    )
    const current = locked.rows[0]
    if (!current) throw bookingNotFound()

    const updated = await client.query(
      `UPDATE bookings
          SET is_absent = $2,
              attendance_changed_at = NOW(),
              attendance_changed_by = $3
        WHERE id = $1
          AND is_absent <> $2
          AND EXISTS (SELECT 1 FROM accountable_bookings WHERE booking_id = $1)`,
      [bookingId, absent, authorId],
    )
    if (updated.rowCount === 1) {
      const notice: AttendanceEmailData = {
        absent,
        userEmail: current.email,
        userFirstName: current.first_name,
        userLastName: current.last_name,
        eventName: current.event_name,
        slotDate: current.slot_date,
        slotTime: current.slot_time,
      }
      return { result: { bookingId, isAbsent: absent, changed: true }, notice }
    }

    // Aucune ligne : présence verrouillée, donc inchangée depuis la lecture. Si
    // elle diffère de l'état demandé, seule la condition « comptable » a pu
    // échouer (créneau annulé ou événement dépublié entre les deux lectures).
    if (!current.accountable || current.is_absent !== absent) {
      throw new ConflictError(BOOKING_NOT_ACCOUNTABLE_MESSAGE, ERROR_CODES.BOOKING_NOT_ACCOUNTABLE)
    }
    return { result: { bookingId, isAbsent: absent, changed: false }, notice: null }
  })

  // `withTransaction` a rendu la main : le COMMIT est fait.
  if (outcome.notice) notifyAttendanceChange(bookingId, outcome.notice)
  return outcome.result
}
