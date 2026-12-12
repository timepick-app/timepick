import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import { ERROR_CODES } from '@timepick/shared'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000'

/**
 * Type d'heures d'un événement et d'un créneau (story 29.2, AD-1 / AD-2) :
 * validation, 404 sur type inconnu, retour à « comme l'événement »,
 * duplication, et volume reclassé (`GET /api/admin/hours/reclassification`).
 * Chaque test tourne dans une transaction rollbackée : un seul refus de
 * contrainte par test (il annule la transaction).
 */
describe('Type d’heures des événements et des créneaux', () => {
  let adminToken: string
  let memberId: string

  async function createTestUser(role: 'admin' | 'user'): Promise<string> {
    const suffix = `${Date.now()}-${Math.random().toString(36).substring(7)}`
    const result = await query<{ id: string }>(
      `INSERT INTO users (email, first_name, role) VALUES ($1, $2, $3) RETURNING id`,
      [`test-hour-assign-${role}-${suffix}@example.com`, 'Test', role],
    )
    return result.rows[0].id
  }

  const admin = () => ({ Authorization: `Bearer ${adminToken}` })

  async function insertType(name: string): Promise<string> {
    const result = await query<{ id: string }>(
      `INSERT INTO hour_types (name, code, color, position)
       VALUES ($1, (SELECT c FROM (SELECT chr(a) || chr(b) AS c FROM generate_series(65, 90) a, generate_series(65, 90) b) x WHERE NOT EXISTS (SELECT 1 FROM hour_types WHERE lower(code) = lower(x.c)) LIMIT 1), 'amber', 1) RETURNING id`,
      [name],
    )
    return result.rows[0].id
  }

  async function defaultTypeId(): Promise<string> {
    return (await query<{ id: string }>(`SELECT id FROM hour_types WHERE is_default`)).rows[0].id
  }

  async function insertEvent(hourTypeId?: string): Promise<string> {
    const result = hourTypeId
      ? await query<{ id: string }>(
          `INSERT INTO events (name, is_published, hour_type_id) VALUES ($1, true, $2) RETURNING id`,
          [`Évt ${Math.random()}`, hourTypeId],
        )
      : await query<{ id: string }>(`INSERT INTO events (name, is_published) VALUES ($1, true) RETURNING id`, [
          `Évt ${Math.random()}`,
        ])
    return result.rows[0].id
  }

  /** Créneau terminé il y a `hoursAgo` h, d'une durée de `minutes`. */
  async function insertSlot(
    eventId: string,
    { hourTypeId = null, hoursAgo = 2, minutes = 60 }: { hourTypeId?: string | null; hoursAgo?: number; minutes?: number } = {},
  ): Promise<string> {
    const result = await query<{ id: string }>(
      `INSERT INTO slots (event_id, start_time, end_time, capacity, hour_type_id)
       VALUES ($1, NOW() - make_interval(hours => $2) - make_interval(mins => $3),
               NOW() - make_interval(hours => $2), 5, $4)
       RETURNING id`,
      [eventId, hoursAgo, minutes, hourTypeId],
    )
    return result.rows[0].id
  }

  async function book(slotId: string, absent = false): Promise<void> {
    await query(`INSERT INTO bookings (slot_id, user_id, is_absent) VALUES ($1, $2, $3)`, [slotId, memberId, absent])
  }

  beforeAll(async () => {
    adminToken = jwt.sign({ ...sessionClaims(), userId: await createTestUser('admin'), role: 'admin' }, JWT_SECRET, { expiresIn: '1h' })
    memberId = await createTestUser('user')
  })

  afterAll(async () => {
    await query(`DELETE FROM users WHERE email LIKE 'test-hour-assign-%'`)
  })

  beforeEach(startTestTransaction)
  afterEach(rollbackTestTransaction)

  describe('événement', () => {
    it('création sans type : type par défaut ; avec type : ce type', async () => {
      const other = await insertType('Associatives')
      const plain = await request(testServer()).post('/api/admin/events').set(admin()).send({ name: 'Sans type 29.2' })
      expect(plain.status).toBe(201)
      expect(plain.body.data.hourTypeId).toBe(await defaultTypeId())

      const typed = await request(testServer())
        .post('/api/admin/events')
        .set(admin())
        .send({ name: 'Typé 29.2', hourTypeId: other })
      expect(typed.status).toBe(201)
      expect(typed.body.data.hourTypeId).toBe(other)
    })

    it('création avec un type inconnu : 404 HOUR_TYPE_NOT_FOUND', async () => {
      const res = await request(testServer())
        .post('/api/admin/events')
        .set(admin())
        .send({ name: 'Inconnu 29.2', hourTypeId: UNKNOWN_ID })
      expect(res.status).toBe(404)
      expect(res.body.code).toBe(ERROR_CODES.HOUR_TYPE_NOT_FOUND)
    })

    it('modification avec un type inconnu : 404 HOUR_TYPE_NOT_FOUND', async () => {
      const eventId = await insertEvent()
      const res = await request(testServer())
        .put(`/api/admin/events/${eventId}`)
        .set(admin())
        .send({ hourTypeId: UNKNOWN_ID })
      expect(res.status).toBe(404)
      expect(res.body.code).toBe(ERROR_CODES.HOUR_TYPE_NOT_FOUND)
    })

    it('type mal formé : 400 VALIDATION_ERROR', async () => {
      const eventId = await insertEvent()
      const res = await request(testServer())
        .put(`/api/admin/events/${eventId}`)
        .set(admin())
        .send({ hourTypeId: 'pas-un-uuid' })
      expect(res.status).toBe(400)
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_ERROR)
    })

    it('modification : le type est enregistré', async () => {
      const other = await insertType('Associatives')
      const eventId = await insertEvent()
      const res = await request(testServer()).put(`/api/admin/events/${eventId}`).set(admin()).send({ hourTypeId: other })
      expect(res.status).toBe(200)
      expect(res.body.data.hourTypeId).toBe(other)
    })

    it('duplication : la copie conserve le type', async () => {
      const other = await insertType('Associatives')
      const eventId = await insertEvent(other)
      const res = await request(testServer()).post(`/api/admin/events/${eventId}/duplicate`).set(admin())
      expect(res.status).toBe(201)
      expect(res.body.data.hourTypeId).toBe(other)
      expect(res.body.data.isPublished).toBe(false)
    })
  })

  describe('créneau', () => {
    const future = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()

    it('création sans type : comme l’événement (null) ; avec type : ce type', async () => {
      const other = await insertType('Associatives')
      const eventId = await insertEvent()
      const plain = await request(testServer())
        .post(`/api/admin/events/${eventId}/slots`)
        .set(admin())
        .send({ startTime: future(24), endTime: future(25), capacity: 2 })
      expect(plain.status).toBe(201)
      expect(plain.body.data.hourTypeId).toBeNull()

      const typed = await request(testServer())
        .post(`/api/admin/events/${eventId}/slots`)
        .set(admin())
        .send({ startTime: future(26), endTime: future(27), capacity: 2, hourTypeId: other })
      expect(typed.status).toBe(201)
      expect(typed.body.data.hourTypeId).toBe(other)
    })

    it('création avec un type inconnu : 404 HOUR_TYPE_NOT_FOUND', async () => {
      const eventId = await insertEvent()
      const res = await request(testServer())
        .post(`/api/admin/events/${eventId}/slots`)
        .set(admin())
        .send({ startTime: future(24), endTime: future(25), capacity: 2, hourTypeId: UNKNOWN_ID })
      expect(res.status).toBe(404)
      expect(res.body.code).toBe(ERROR_CODES.HOUR_TYPE_NOT_FOUND)
    })

    it('modification avec un type inconnu : 404 HOUR_TYPE_NOT_FOUND', async () => {
      const slotId = await insertSlot(await insertEvent())
      const res = await request(testServer()).put(`/api/admin/slots/${slotId}`).set(admin()).send({ hourTypeId: UNKNOWN_ID })
      expect(res.status).toBe(404)
      expect(res.body.code).toBe(ERROR_CODES.HOUR_TYPE_NOT_FOUND)
    })

    it('créneau terminé et réservé : type modifiable, null remet « comme l’événement », sans notification', async () => {
      const other = await insertType('Associatives')
      const slotId = await insertSlot(await insertEvent())
      await book(slotId)

      const typed = await request(testServer()).put(`/api/admin/slots/${slotId}`).set(admin()).send({ hourTypeId: other })
      expect(typed.status).toBe(200)
      expect(typed.body.data.hourTypeId).toBe(other)
      expect(typed.body.notified).toBe(0)
      expect(typed.body.failed).toBe(0)

      const reset = await request(testServer()).put(`/api/admin/slots/${slotId}`).set(admin()).send({ hourTypeId: null })
      expect(reset.status).toBe(200)
      expect(reset.body.data.hourTypeId).toBeNull()
    })
  })

  describe('GET /api/admin/hours/reclassification', () => {
    const reclassify = (params: Record<string, string>) =>
      request(testServer()).get('/api/admin/hours/reclassification').query(params).set(admin())

    it('événement : seules les réservations comptables des créneaux sans type propre', async () => {
      const other = await insertType('Associatives')
      const eventId = await insertEvent()
      const follower = await insertSlot(eventId, { minutes: 90 })
      const ownType = await insertSlot(eventId, { hourTypeId: other, minutes: 60 })
      const absentOnly = await insertSlot(eventId, { minutes: 30 })
      const upcoming = await insertSlot(eventId, { hoursAgo: -5, minutes: 120 })
      await book(follower)
      await book(ownType)
      await book(absentOnly, true)
      await book(upcoming)

      const res = await reclassify({ eventId })
      expect(res.status).toBe(200)
      expect(res.body.data).toEqual({ minutes: 90, hours: 1.5 })
    })

    it('créneau : ses réservations comptables, type propre ou non', async () => {
      const other = await insertType('Associatives')
      const slotId = await insertSlot(await insertEvent(), { hourTypeId: other, minutes: 45 })
      await book(slotId)

      const res = await reclassify({ slotId })
      expect(res.status).toBe(200)
      expect(res.body.data).toEqual({ minutes: 45, hours: 0.75 })
    })

    it('sans heures réalisées (créneau à venir) : total nul, aucune confirmation à afficher', async () => {
      const eventId = await insertEvent()
      await book(await insertSlot(eventId, { hoursAgo: -5 }))

      const res = await reclassify({ eventId })
      expect(res.status).toBe(200)
      expect(res.body.data).toEqual({ minutes: 0, hours: 0 })
    })

    it('aucun ou deux paramètres, identifiant mal formé : 400 VALIDATION_ERROR', async () => {
      const cases: Record<string, string>[] = [{}, { eventId: UNKNOWN_ID, slotId: UNKNOWN_ID }, { slotId: 'x' }]
      for (const params of cases) {
        const res = await reclassify(params)
        expect(res.status).toBe(400)
        expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR)
      }
    })
  })
})
