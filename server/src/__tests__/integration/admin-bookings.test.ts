import { setImmediate as flushCallbacks } from 'timers/promises'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import type { AdminRosterEntry, Slot } from '@timepick/shared'
import { sessionClaims } from '../helpers/auth'
import { testServer } from '../helpers/test-server'
import { waitForCalls } from '../helpers/wait-for-calls'
import { query } from '../../db'
import * as emailSendService from '../../services/email-send.service'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'
const HOUR = 3_600_000

/**
 * Inscription et retrait d'un membre par un administrateur. Sans transaction de
 * test : la concurrence se vérifie sur de vraies connexions.
 */
describe('Inscription d\'un membre par un administrateur', () => {
  const ids: Record<'admin' | 'alice' | 'bruno' | 'chloe', string> = { admin: '', alice: '', bruno: '', chloe: '' }
  let eventId: string
  let sendReservationEmail: jest.SpyInstance
  let sendUnregistrationEmail: jest.SpyInstance

  const token = (userId: string, role: 'admin' | 'user' = 'user') =>
    jwt.sign({ ...sessionClaims(), userId, role }, JWT_SECRET, { expiresIn: '1h' })
  const auth = (user: keyof typeof ids) => `Bearer ${token(ids[user], user === 'admin' ? 'admin' : 'user')}`

  /** Créneau de deux heures, début décalé de `startsIn` heures. */
  async function slot(startsIn: number, { capacity = 2, cancelled = false, event = eventId } = {}): Promise<string> {
    const start = new Date(Date.now() + startsIn * HOUR)
    const result = await query<{ id: string }>(
      `INSERT INTO slots (event_id, start_time, end_time, capacity, cancelled_at)
       VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN NOW() END) RETURNING id`,
      [event, start, new Date(start.getTime() + 2 * HOUR), capacity, cancelled],
    )
    return result.rows[0].id
  }

  const book = (slotId: string, user: keyof typeof ids | { id: string }, notify = false, as: keyof typeof ids = 'admin') =>
    request(testServer())
      .post(`/api/admin/slots/${slotId}/bookings`)
      .set('Authorization', auth(as))
      .send({ userId: typeof user === 'string' ? ids[user] : user.id, notify })

  const remove = (bookingId: string, notify: boolean | string = false) =>
    request(testServer()).delete(`/api/admin/bookings/${bookingId}?notify=${notify}`).set('Authorization', auth('admin'))

  const selfBook = async (slotId: string, user: keyof typeof ids): Promise<string> =>
    (await query<{ id: string }>('INSERT INTO bookings (slot_id, user_id) VALUES ($1, $2) RETURNING id', [slotId, ids[user]])).rows[0].id

  const bookedUsers = async (slotId: string) =>
    (await query<{ user_id: string }>('SELECT user_id FROM bookings WHERE slot_id = $1', [slotId])).rows.map((r) => r.user_id)

  const isInvited = async (user: keyof typeof ids) =>
    (await query('SELECT 1 FROM event_users WHERE event_id = $1 AND user_id = $2', [eventId, ids[user]])).rowCount === 1

  const rosterOf = async (slotId: string): Promise<AdminRosterEntry[]> => {
    const res = await request(testServer()).get(`/api/admin/events/${eventId}/slots`).set('Authorization', auth('admin'))
    return (res.body.data as Slot[]).find((s) => s.id === slotId)?.roster ?? []
  }

  const declareHours = (user: keyof typeof ids, startsIn: number, hours: number) =>
    query(
      `INSERT INTO hour_entries (user_id, hour_type_id, start_time, end_time, status)
       VALUES ($1, default_hour_type_id(), $2, $3, 'validated')`,
      [ids[user], new Date(Date.now() + startsIn * HOUR), new Date(Date.now() + (startsIn + hours) * HOUR)],
    )

  beforeEach(async () => {
    sendReservationEmail = jest.spyOn(emailSendService, 'sendReservationEmail').mockResolvedValue(true)
    sendUnregistrationEmail = jest.spyOn(emailSendService, 'sendUnregistrationEmail').mockResolvedValue(true)
    for (const [key, first, last, role] of [
      ['admin', 'Paul', 'Recette', 'admin'],
      ['alice', 'Alice', 'Martin', 'user'],
      ['bruno', 'Bruno', 'Petit', 'user'],
      ['chloe', 'Chloé', 'Roux', 'user'],
    ] as const) {
      const created = await query<{ id: string }>(
        'INSERT INTO users (email, first_name, last_name, role) VALUES ($1, $2, $3, $4) RETURNING id',
        [`admin-bookings-${key}@test.com`, first, last, role],
      )
      ids[key] = created.rows[0].id
    }
    const event = await query<{ id: string }>(
      `INSERT INTO events (name, is_published, opens_at) VALUES ('Admin bookings event', true, NOW() + INTERVAL '30 days') RETURNING id`,
    )
    eventId = event.rows[0].id
    await query('INSERT INTO event_users (event_id, user_id) VALUES ($1, $2), ($1, $3)', [eventId, ids.alice, ids.bruno])
  })

  afterEach(async () => {
    await flushCallbacks()
    await query("DELETE FROM events WHERE name LIKE 'Admin bookings event%'")
    await query("DELETE FROM users WHERE email LIKE 'admin-bookings-%@test.com'")
    jest.restoreAllMocks()
  })

  describe('POST /api/admin/slots/:id/bookings', () => {
    it('inscrit avant l\'ouverture des inscriptions, enregistre l\'auteur et prévient le membre', async () => {
      const slotId = await slot(24)

      await query(`UPDATE slots SET description = 'Buvette' WHERE id = $1`, [slotId])
      const res = await book(slotId, 'alice', true)

      expect(res.status).toBe(201)
      const [entry] = await rosterOf(slotId)
      expect(entry).toMatchObject({
        bookingId: res.body.data.bookingId,
        userId: ids.alice,
        adminBookedAt: expect.any(String),
        adminBookedBy: { id: ids.admin, name: 'Paul Recette' },
      })
      await waitForCalls(sendReservationEmail)
      expect(sendReservationEmail).toHaveBeenCalledTimes(1)
      expect(sendReservationEmail.mock.calls[0][0]).toMatchObject({ userEmail: 'admin-bookings-alice@test.com', eventId, slotDescription: 'Buvette' })
    })

    it('notify: false : aucun e-mail', async () => {
      expect((await book(await slot(24), 'alice')).status).toBe(201)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(sendReservationEmail).not.toHaveBeenCalled()
    })

    it('ajoute un membre non invité aux invités', async () => {
      expect(await isInvited('chloe')).toBe(false)
      expect((await book(await slot(24), 'chloe')).status).toBe(201)
      expect(await isInvited('chloe')).toBe(true)
    })

    it('auteur supprimé : la date reste, sans auteur ; inscription par le membre : ni l\'un ni l\'autre', async () => {
      const slotId = await slot(24)
      const other = await query<{ id: string }>(
        `INSERT INTO users (email, first_name, role) VALUES ('admin-bookings-other@test.com', 'Autre', 'admin') RETURNING id`,
      )
      await request(testServer())
        .post(`/api/admin/slots/${slotId}/bookings`)
        .set('Authorization', `Bearer ${token(other.rows[0].id, 'admin')}`)
        .send({ userId: ids.alice, notify: false })
      await query('DELETE FROM users WHERE id = $1', [other.rows[0].id])
      await selfBook(slotId, 'bruno')

      const roster = await rosterOf(slotId)
      expect(roster.find((e) => e.userId === ids.alice)).toMatchObject({ adminBookedAt: expect.any(String), adminBookedBy: null })
      expect(roster.find((e) => e.userId === ids.bruno)).toMatchObject({ adminBookedAt: null, adminBookedBy: null })
    })

    it.each([
      ['complet', 'SLOT_FULL', 409, async () => { const id = await slot(24, { capacity: 1 }); await selfBook(id, 'bruno'); return id }],
      ['annulé', 'SLOT_CANCELLED', 409, () => slot(24, { cancelled: true })],
      ['inconnu', 'SLOT_NOT_FOUND', 404, async () => '00000000-0000-4000-8000-000000000000'],
      ['d\'identifiant mal formé', 'SLOT_NOT_FOUND', 404, async () => 'abc'],
      ['d\'un événement en brouillon', 'EVENT_NOT_PUBLISHED', 403, async () => {
        await query('UPDATE events SET is_published = false WHERE id = $1', [eventId])
        return slot(24)
      }],
    ] as Array<[string, string, number, () => Promise<string>]>)(
      'créneau %s : %s, personne inscrit ni ajouté aux invités, aucun e-mail',
      async (_label, code, status, target) => {
        const slotId = await target()

        const res = await book(slotId, 'chloe', true)

        expect(res.status).toBe(status)
        expect(res.body.error.code).toBe(code)
        expect(await isInvited('chloe')).toBe(false)
        const booked = await query('SELECT 1 FROM bookings WHERE user_id = $1', [ids.chloe])
        expect(booked.rowCount).toBe(0)
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(sendReservationEmail).not.toHaveBeenCalled()
      },
    )

    it('déjà inscrit : ALREADY_BOOKED, même sur un créneau complet ou terminé', async () => {
      for (const startsIn of [24, -5]) {
        const slotId = await slot(startsIn, { capacity: 1 })
        await selfBook(slotId, 'alice')
        const res = await book(slotId, 'alice')
        expect(res.status).toBe(409)
        expect(res.body.error.code).toBe('ALREADY_BOOKED')
      }
    })

    it('membre inconnu : 404 USER_NOT_FOUND ; corps incomplet : 400', async () => {
      const slotId = await slot(24)
      const unknown = await book(slotId, { id: '00000000-0000-4000-8000-000000000000' })
      expect(unknown.status).toBe(404)
      expect(unknown.body.error.code).toBe('USER_NOT_FOUND')
      const incomplete = await request(testServer())
        .post(`/api/admin/slots/${slotId}/bookings`)
        .set('Authorization', auth('admin'))
        .send({ userId: ids.alice })
      expect(incomplete.status).toBe(400)
    })

    it('réservé aux administrateurs', async () => {
      const slotId = await slot(24)
      expect((await book(slotId, 'alice', false, 'bruno')).status).toBe(403)
      expect(await bookedUsers(slotId)).toEqual([])
    })

    it("créneau terminé : la réservation compte dans les heures, l'e-mail en donne la durée ; en cours : confirmation ordinaire", async () => {
      const slotId = await slot(-5)
      const res = await book(slotId, 'alice', true)
      expect(res.status).toBe(201)
      expect((await book(await slot(-1), 'bruno', true)).status).toBe(201)
      await waitForCalls(sendReservationEmail, 2)
      const sent = Object.fromEntries(sendReservationEmail.mock.calls.map(([data]) => [data.userEmail, data.recordedDuration]))
      expect(sent).toEqual({ 'admin-bookings-alice@test.com': '2h', 'admin-bookings-bruno@test.com': undefined })
      const counted = await query<{ duration_minutes: number }>(
        'SELECT duration_minutes FROM accountable_hours WHERE source_id = $1',
        [res.body.data.bookingId],
      )
      expect(counted.rows).toEqual([{ duration_minutes: 120 }])
    })

    it('créneau terminé, heures déclarées au même moment : refus qui les nomme', async () => {
      const slotId = await slot(-5)
      await declareHours('alice', -4, 2)
      const res = await book(slotId, 'alice')
      expect(res.status).toBe(409)
      expect(res.body.error.code).toBe('HOUR_ENTRY_OVERLAP')
      expect(res.body.error.details.source).toBe('entry')
      expect(res.body.error.message).toMatch(/déjà des heures déclarées au même moment : .*\d{2}:\d{2} → \d{2}:\d{2}/)
      expect(await bookedUsers(slotId)).toEqual([])
    })

    it('créneau terminé, autre créneau au même moment : refus ; accepté s\'il y était absent', async () => {
      const other = await selfBook(await slot(-6), 'alice')
      const slotId = await slot(-5)
      const res = await book(slotId, 'alice')
      expect(res.body.error).toMatchObject({ code: 'HOUR_ENTRY_OVERLAP', details: { source: 'booking' } })

      await query('UPDATE bookings SET is_absent = true WHERE id = $1', [other])
      expect((await book(slotId, 'alice')).status).toBe(201)
    })

    it('créneau en cours : même contrôle ; à venir : aucun ; heures contiguës : acceptées', async () => {
      await declareHours('alice', -2, 1.5)
      expect((await book(await slot(-1), 'alice')).body.error.code).toBe('HOUR_ENTRY_OVERLAP')
      expect((await book(await slot(-1), 'bruno')).status).toBe(201)

      await selfBook(await slot(24), 'alice')
      expect((await book(await slot(25), 'alice')).status).toBe(201)

      const end = new Date(Date.now() - 10 * HOUR)
      await query(
        `INSERT INTO hour_entries (user_id, hour_type_id, start_time, end_time, status) VALUES ($1, default_hour_type_id(), $2, $3, 'validated')`,
        [ids.alice, new Date(end.getTime() - HOUR), end],
      )
      const contiguous = await query<{ id: string }>(
        `INSERT INTO slots (event_id, start_time, end_time, capacity) VALUES ($1, $2, $3, 1) RETURNING id`,
        [eventId, end, new Date(end.getTime() + HOUR)],
      )
      expect((await book(contiguous.rows[0].id, 'alice')).status).toBe(201)
    })

    it('dernière place demandée par trois inscriptions simultanées : une seule passe', async () => {
      const slotId = await slot(24, { capacity: 1 })
      const results = await Promise.all((['alice', 'bruno', 'chloe'] as const).map((user) => book(slotId, user)))
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409])
      expect(await bookedUsers(slotId)).toHaveLength(1)
    })

    it('déclaration d\'heures simultanée au même moment : une seule des deux compte', async () => {
      const type = await query<{ id: string }>('SELECT default_hour_type_id() AS id')
      for (let round = 0; round < 5; round += 1) {
        const startsIn = -10 - round * 4
        const slotId = await slot(startsIn)
        const start = Date.now() + startsIn * HOUR
        const [booked, declared] = await Promise.all([
          book(slotId, 'alice'),
          request(testServer()).post('/api/me/hour-entries').set('Authorization', auth('alice')).send({
            hourTypeId: type.rows[0].id,
            eventId: null,
            startTime: new Date(start).toISOString(),
            endTime: new Date(start + HOUR).toISOString(),
          }),
        ])
        expect([booked.status, declared.status].sort()).toEqual([201, 409])
      }
    })
  })

  describe('DELETE /api/admin/bookings/:id', () => {
    it.each([['à venir', 24], ['en cours', -1]])('créneau %s : retire, prévient si demandé, laisse le membre invité', async (_label, startsIn) => {
      const slotId = await slot(startsIn as number)
      const alice = await selfBook(slotId, 'alice')
      const bruno = await selfBook(slotId, 'bruno')

      expect((await remove(alice, true)).status).toBe(200)
      expect((await remove(bruno, false)).status).toBe(200)

      expect(await bookedUsers(slotId)).toEqual([])
      expect(await isInvited('alice')).toBe(true)
      await waitForCalls(sendUnregistrationEmail)
      expect(sendUnregistrationEmail).toHaveBeenCalledTimes(1)
      expect(sendUnregistrationEmail.mock.calls[0][0]).toMatchObject({ userEmail: 'admin-bookings-alice@test.com' })
    })

    it('créneau terminé, annulé ou événement en brouillon : refusé, inscrit conservé', async () => {
      const ended = await slot(-5)
      const cancelled = await slot(24, { cancelled: true })
      const upcoming = await slot(48)
      const [a, b, c] = [await selfBook(ended, 'alice'), await selfBook(cancelled, 'alice'), await selfBook(upcoming, 'alice')]

      expect((await remove(a, true)).body.error.code).toBe('SLOT_PAST')
      expect((await remove(b, true)).body.error.code).toBe('SLOT_CANCELLED')
      await query('UPDATE events SET is_published = false WHERE id = $1', [eventId])
      expect((await remove(c, true)).body.error.code).toBe('EVENT_NOT_PUBLISHED')

      const kept = await query('SELECT 1 FROM bookings WHERE user_id = $1', [ids.alice])
      expect(kept.rowCount).toBe(3)
      expect(sendUnregistrationEmail).not.toHaveBeenCalled()
    })

    it('déjà retiré ou identifiant mal formé : 404 ; notify absent : 400', async () => {
      const booking = await selfBook(await slot(24), 'alice')
      expect((await remove(booking, 'peut-être')).status).toBe(400)
      expect((await remove(booking)).status).toBe(200)
      expect((await remove(booking)).body.error.code).toBe('BOOKING_NOT_FOUND')
      expect((await remove('abc')).status).toBe(404)
    })
  })

  it('le membre voit sa réservation, sans savoir qui l\'a faite', async () => {
    const slotId = await slot(24)
    await book(slotId, 'alice')
    const responses = await Promise.all([
      request(testServer()).get('/api/me/slots').set('Authorization', auth('alice')),
      request(testServer()).get('/api/public/reservations').set('Authorization', auth('alice')),
      request(testServer()).get(`/api/public/events/${eventId}/slots`).set('Authorization', auth('alice')),
    ])
    expect(JSON.stringify(responses[0].body)).toContain(slotId)
    for (const res of responses) {
      expect(res.status).toBe(200)
      expect(JSON.stringify(res.body)).not.toMatch(/admin_?booked/i)
    }
  })
})
