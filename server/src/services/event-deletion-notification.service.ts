import type { PoolClient } from 'pg'
import type { EventDeletionNotice } from '@timepick/shared'
import { sendEventCancellationEmail } from './email.service'
import { formatSlotEmailDate, formatSlotEmailTime } from '../utils/slotEmailFormat'

/**
 * Prévient les inscrits d'un événement supprimé.
 *
 * La suppression emporte créneaux et réservations : contrairement à
 * l'annulation d'un créneau, il ne reste rien en base pour un renvoi ultérieur.
 * Les destinataires sont donc lus AVANT la suppression, dans sa transaction,
 * et les adresses en échec sont rendues à l'administrateur.
 */

interface BookingRow {
  event_id: string
  event_name: string
  user_id: string
  email: string
  first_name: string
  start_time: Date
  end_time: Date
}

export interface EventDeletionRecipient {
  email: string
  firstName: string
  eventName: string
  slots: { date: string; time: string }[]
}

/**
 * Inscrits à prévenir, un par membre et par événement, avec tous leurs créneaux
 * non terminés. Une réservation dont l'annulation a déjà été notifiée est
 * exclue. Les créneaux sont verrouillés d'abord : une réservation concurrente
 * est soit lue ici, soit refusée après la suppression, jamais perdue sans avis.
 */
export async function collectEventDeletionRecipients(
  client: PoolClient,
  eventIds: string[],
): Promise<EventDeletionRecipient[]> {
  await client.query('SELECT id FROM slots WHERE event_id = ANY($1) ORDER BY id FOR UPDATE', [eventIds])
  const { rows } = await client.query<BookingRow>(
    `SELECT e.id AS event_id, e.name AS event_name, u.id AS user_id, u.email, u.first_name, s.start_time, s.end_time
       FROM bookings b
       JOIN slots s ON b.slot_id = s.id
       JOIN events e ON s.event_id = e.id
       JOIN users u ON b.user_id = u.id
      WHERE e.id = ANY($1)
        AND s.end_time > NOW()
        AND b.cancellation_notified_at IS NULL
      ORDER BY e.name, u.email, s.start_time`,
    [eventIds],
  )

  const recipients = new Map<string, EventDeletionRecipient>()
  for (const row of rows) {
    const key = `${row.event_id}:${row.user_id}`
    let recipient = recipients.get(key)
    if (!recipient) {
      recipient = { email: row.email, firstName: row.first_name, eventName: row.event_name, slots: [] }
      recipients.set(key, recipient)
    }
    recipient.slots.push({
      date: formatSlotEmailDate(row.start_time, row.end_time),
      time: formatSlotEmailTime(row.start_time, row.end_time),
    })
  }
  return [...recipients.values()]
}

/** À appeler APRÈS le commit : un e-mail ne part jamais pour une suppression annulée. */
export async function notifyEventDeletion(recipients: EventDeletionRecipient[]): Promise<EventDeletionNotice> {
  const results = await Promise.allSettled(recipients.map(sendEventCancellationEmail))
  const failed = recipients.filter((_, i) => {
    const result = results[i]
    return result.status === 'rejected' || !result.value
  })
  if (failed.length > 0) {
    console.warn(`[Event Deletion] ${failed.length} e-mail(s) d'annulation non envoyé(s)`)
  }
  return {
    notified: recipients.length - failed.length,
    failedRecipients: [...new Set(failed.map((r) => r.email))],
  }
}
