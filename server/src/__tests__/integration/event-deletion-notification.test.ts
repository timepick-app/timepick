/**
 * Suppression d'un événement : les inscrits aux créneaux à venir sont prévenus.
 * `sendMailWithFallback` est la seule frontière simulée : rendu, sujet et
 * sélection des destinataires sont réels.
 */
jest.mock('../../services/email-transport.service', () => ({
  ...jest.requireActual('../../services/email-transport.service'),
  getTransporter: jest.fn().mockResolvedValue({}),
  getFromAddress: jest.fn().mockResolvedValue('École <ecole@example.com>'),
  sendMailWithFallback: jest.fn(),
}))

import { query, withTransaction } from '../../db'
import { eventService } from '../../services/event.service'
import { sendMailWithFallback } from '../../services/email-transport.service'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'

const mockSend = sendMailWithFallback as jest.MockedFunction<typeof sendMailWithFallback>

interface Mail { to: string; subject: string; html: string; text: string }
const mails = (): Mail[] => mockSend.mock.calls.map((call) => call[1] as unknown as Mail)

async function createEvent(name: string): Promise<string> {
  return (await query<{ id: string }>('INSERT INTO events (name, is_published) VALUES ($1, true) RETURNING id', [name])).rows[0].id
}
async function createUser(email: string): Promise<string> {
  return (await query<{ id: string }>('INSERT INTO users (email, first_name) VALUES ($1, $2) RETURNING id', [email, 'Zoé'])).rows[0].id
}
async function book(eventId: string, userId: string, start: string, end: string): Promise<void> {
  const slot = await query<{ id: string }>(
    'INSERT INTO slots (event_id, start_time, end_time, capacity) VALUES ($1, $2, $3, 2) RETURNING id',
    [eventId, start, end],
  )
  await query('INSERT INTO bookings (slot_id, user_id) VALUES ($1, $2)', [slot.rows[0].id, userId])
}

// Hors transaction de test : deux connexions réelles doivent se croiser.
describe('suppression groupée pendant une inscription', () => {
  const EMAIL = 'lock-del@example.com'
  afterEach(async () => {
    await query("DELETE FROM events WHERE name = 'ZZ Verrou'")
    await query('DELETE FROM users WHERE email = $1', [EMAIL])
  })

  it('attend le créneau sans bloquer l\'ajout aux invités', async () => {
    mockSend.mockReset().mockResolvedValue(true)
    const eventId = await createEvent('ZZ Verrou')
    const userId = await createUser(EMAIL)
    await book(eventId, userId, '2099-07-01T08:00:00Z', '2099-07-01T09:00:00Z')

    // Mêmes verrous que l'inscription d'un membre non invité : créneau, puis `event_users`.
    const { deletion } = await withTransaction(async (client) => {
      await client.query('SELECT id FROM slots WHERE event_id = $1 FOR UPDATE', [eventId])
      const deletion = eventService.bulkDeleteEvents([eventId])
      const { rows: [{ pid }] } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      let blocked = false
      while (!blocked) {
        blocked = (await query('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])).rows.length > 0
      }
      await client.query('INSERT INTO event_users (event_id, user_id) VALUES ($1, $2)', [eventId, userId])
      return { deletion }
    })
    expect(await deletion).toMatchObject({ deleted: 1, deletedBookings: 1 })
  })
})

describe('suppression d\'événement — e-mail aux inscrits', () => {
  beforeEach(async () => {
    await startTestTransaction()
    mockSend.mockReset().mockResolvedValue(true)
  })
  afterEach(rollbackTestTransaction)

  it('envoie un seul e-mail par membre, avec tous ses créneaux à venir et sans lien vers l\'événement', async () => {
    const eventId = await createEvent('Fête <été>')
    const zoe = await createUser('zoe-del@example.com')
    await book(eventId, zoe, '2099-07-01T08:00:00Z', '2099-07-01T09:00:00Z')
    await book(eventId, zoe, '2099-07-02T08:00:00Z', '2099-07-02T09:00:00Z')

    const notice = await eventService.deleteEvent(eventId)

    expect(notice).toEqual({ notified: 1, failedRecipients: [] })
    expect(mails()).toHaveLength(1)
    const [mail] = mails()
    expect(mail.to).toBe('zoe-del@example.com')
    expect(mail.subject).toBe('Événement annulé - Fête <été>')
    expect(mail.html).toContain('01/07/2099')
    expect(mail.html).toContain('02/07/2099')
    expect(mail.html).toContain('Fête &lt;été&gt;')
    expect(mail.html).not.toContain(eventId)
    expect(mail.html).not.toContain('Ce lien est personnel')
  })

  it('ne prévient pas pour un créneau terminé', async () => {
    const eventId = await createEvent('Passé')
    await book(eventId, await createUser('past-del@example.com'), '2020-07-01T08:00:00Z', '2020-07-01T09:00:00Z')

    expect(await eventService.deleteEvent(eventId)).toEqual({ notified: 0, failedRecipients: [] })
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('supprime quand même et rend l\'adresse si l\'envoi échoue', async () => {
    const eventId = await createEvent('Échec')
    await book(eventId, await createUser('fail-del@example.com'), '2099-07-01T08:00:00Z', '2099-07-01T09:00:00Z')
    mockSend.mockResolvedValue(false)

    expect(await eventService.deleteEvent(eventId)).toEqual({ notified: 0, failedRecipients: ['fail-del@example.com'] })
    expect((await query('SELECT 1 FROM events WHERE id = $1', [eventId])).rows).toHaveLength(0)
  })

  it('rend null sans e-mail pour un événement introuvable', async () => {
    expect(await eventService.deleteEvent('00000000-0000-0000-0000-000000000000')).toBeNull()
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('suppression groupée : un e-mail par événement', async () => {
    const [a, b] = [await createEvent('Groupe A'), await createEvent('Groupe B')]
    const zoe = await createUser('bulk-del@example.com')
    await book(a, zoe, '2099-07-01T08:00:00Z', '2099-07-01T09:00:00Z')
    await book(b, zoe, '2099-07-01T10:00:00Z', '2099-07-01T11:00:00Z')

    expect(await eventService.bulkDeleteEvents([a, b])).toEqual({
      deleted: 2, deletedBookings: 2, notFound: 0, notified: 2, failedRecipients: [],
    })
    expect(mails().map((m) => m.subject).sort()).toEqual(['Événement annulé - Groupe A', 'Événement annulé - Groupe B'])
  })

  it('affiche le nom de l\'organisation en tête de l\'e-mail', async () => {
    await query(
      `INSERT INTO app_config (key, value) VALUES ('organization_name', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      ['École $& <Test>'],
    )
    const eventId = await createEvent('Nom')
    await book(eventId, await createUser('name-del@example.com'), '2099-07-01T08:00:00Z', '2099-07-01T09:00:00Z')

    await eventService.deleteEvent(eventId)

    expect(mails()[0].text).toContain('École $& <Test>')
    expect(mails()[0].text).not.toContain('TimePick')
  })
})
