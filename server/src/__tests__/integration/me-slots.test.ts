import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import {
  startTestTransaction,
  rollbackTestTransaction
} from '../helpers/transaction'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

/**
 * Tests d'intégration de `GET /api/me/slots` (Story 1.8).
 *
 * Pattern A (transaction rollback) : les users sont créés en beforeAll via
 * `query()` et persistent pour le fichier ; les events/slots/bookings sont
 * créés DANS la transaction (via les helpers `query()`) et rollbackés en
 * afterEach. Le serveur partagé (testServer) tourne dans le process Jest, donc
 * la requête HTTP voit l'état de la transaction courante (même client central).
 *
 * Helpers copiés/collés depuis me-events.test.ts (anti-pattern #3 : ne pas
 * extraire en shared helper — story scope limitée). `createSlot` étendu d'un
 * paramètre `durationMinutes` (défaut 60) pour le test « 1h30 » (AC2).
 */
describe('GET /api/me/slots', () => {
  let memberToken: string
  let otherMemberToken: string
  let memberUserId: string
  let otherMemberUserId: string

  /** Crée un user de test (role='user'). Persistant pour le fichier. */
  async function createTestUser(label: string): Promise<{ id: string }> {
    const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).substring(7)}`
    const result = await query(
      `INSERT INTO users (email, first_name, role)
       VALUES ($1, $2, 'user')
       RETURNING id`,
      [`test-me-slots-${label}-${uniqueSuffix}@example.com`, label]
    )
    return result.rows[0]
  }

  function generateMemberToken(userId: string): string {
    return jwt.sign({ ...sessionClaims(), userId, role: 'user' }, JWT_SECRET, { expiresIn: '1h' })
  }

  beforeAll(async () => {
    const member = await createTestUser('Member')
    memberUserId = member.id
    memberToken = generateMemberToken(memberUserId)

    const other = await createTestUser('Other')
    otherMemberUserId = other.id
    otherMemberToken = generateMemberToken(otherMemberUserId)
  })

  beforeEach(async () => {
    await startTestTransaction()
    // Sans exercice, le total court depuis le début (AD-9) : les attentes de
    // ce fichier ne dépendent d'aucune référence. Rollback en fin de test.
    await query('DELETE FROM exercises')
  })

  afterEach(async () => {
    await rollbackTestTransaction()
  })

  // Les users sont créés en beforeAll HORS transaction (committés) : nettoyage
  // explicite pour éviter l'accumulation de rows orphelines à chaque run.
  afterAll(async () => {
    await query(`DELETE FROM users WHERE email LIKE 'test-me-slots-%@example.com'`)
  })

  // --- Helpers de fixtures (créés DANS la transaction, rollback auto) ---

  /** Crée un événement (publié par défaut) et retourne son UUID. */
  async function createTestEvent(
    name: string,
    options: { published?: boolean } = {}
  ): Promise<string> {
    const published = options.published ?? true
    const uniqueName = `${name} ${Date.now()}-${Math.random().toString(36).substring(7)}`
    const result = await query(
      `INSERT INTO events (name, is_published) VALUES ($1, $2) RETURNING id`,
      [uniqueName, published]
    )
    return result.rows[0].id
  }

  /** Rattache un user à un événement (table event_users). */
  async function attachUser(eventId: string, userId: string): Promise<void> {
    await query(
      `INSERT INTO event_users (event_id, user_id) VALUES ($1, $2)`,
      [eventId, userId]
    )
  }

  /**
   * Crée un créneau actif (cancelled_at NULL) et retourne son UUID.
   * @param durationMinutes - durée en minutes (défaut 60). Étend le helper
   *   me-events.test.ts pour le test « 1h30 » (AC2).
   */
  async function createSlot(
    eventId: string,
    start: Date,
    capacity = 5,
    durationMinutes = 60
  ): Promise<string> {
    const end = new Date(start.getTime() + durationMinutes * 60 * 1000)
    const result = await query(
      `INSERT INTO slots (event_id, start_time, end_time, capacity, description)
       VALUES ($1, $2, $3, $4, 'Buvette') RETURNING id`,
      [eventId, start, end, capacity]
    )
    return result.rows[0].id
  }

  /** Marque un créneau comme annulé (soft-delete). */
  async function cancelSlot(slotId: string): Promise<void> {
    await query(`UPDATE slots SET cancelled_at = NOW() WHERE id = $1`, [slotId])
  }

  /** Crée une réservation d'un user sur un créneau. */
  async function createBooking(slotId: string, userId: string): Promise<void> {
    await query(
      `INSERT INTO bookings (slot_id, user_id) VALUES ($1, $2)`,
      [slotId, userId]
    )
  }

  const FUTURE = (): Date => new Date(Date.now() + 10 * 86400 * 1000) // +10j
  const PAST = (): Date => new Date(Date.now() - 10 * 86400 * 1000) // -10j

  describe('authentification — AC5 (déléguée à requireAuth)', () => {
    it('401 sans header Authorization sur GET /slots', async () => {
      const res = await request(testServer()).get('/api/me/slots')

      expect(res.status).toBe(401)
      expect(res.body).toHaveProperty('error')
    })

    it("401 avec un token invalide sur GET /slots ('Bearer invalid')", async () => {
      const res = await request(testServer())
        .get('/api/me/slots')
        .set('Authorization', 'Bearer invalid')

      expect(res.status).toBe(401)
      expect(res.body).toHaveProperty('error')
    })
  })

  describe('contenu — AC2/AC6', () => {
    it('AC2 — shape { upcoming } : créneaux à venir seulement, passés et en cours exclus', async () => {
      const eventId = await createTestEvent('Event Slots AC2')
      await attachUser(eventId, memberUserId)

      const futureSlot1 = await createSlot(eventId, FUTURE())
      const futureSlot2 = await createSlot(eventId, new Date(Date.now() + 12 * 86400 * 1000))
      const pastSlot = await createSlot(eventId, PAST())
      const inProgressSlot = await createSlot(eventId, new Date(Date.now() - 30 * 60 * 1000), 5, 60)
      await createBooking(futureSlot1, memberUserId)
      await createBooking(futureSlot2, memberUserId)
      await createBooking(pastSlot, memberUserId)
      await createBooking(inProgressSlot, memberUserId)

      const res = await request(testServer())
        .get('/api/me/slots')
        .set('Authorization', `Bearer ${memberToken}`)

      expect(res.status).toBe(200)
      expect(Object.keys(res.body.data)).toEqual(['upcoming'])
      expect(res.body.data.upcoming.map((b: { slotUuid: string }) => b.slotUuid)).toEqual([futureSlot1, futureSlot2])
    })

    it('AC2 — membre sans booking : upcoming vide', async () => {
      const eventId = await createTestEvent('Event Vide AC2')
      await attachUser(eventId, memberUserId)
      await createSlot(eventId, FUTURE())

      const res = await request(testServer())
        .get('/api/me/slots')
        .set('Authorization', `Bearer ${memberToken}`)

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual({ upcoming: [] })
    })

    it('AC2 — cancelled booking reste visible dans upcoming avec status=cancelled', async () => {
      const eventId = await createTestEvent('Event Status AC2')
      await attachUser(eventId, memberUserId)
      const futureCancelledSlot = await createSlot(eventId, FUTURE())
      await createBooking(futureCancelledSlot, memberUserId)
      await cancelSlot(futureCancelledSlot)

      const res = await request(testServer())
        .get('/api/me/slots')
        .set('Authorization', `Bearer ${memberToken}`)

      expect(res.status).toBe(200)
      expect(res.body.data.upcoming).toHaveLength(1)
      expect(res.body.data.upcoming[0].status).toBe('cancelled')
      // Champs camelCase présents (conversion auto via middleware).
      const booking = res.body.data.upcoming[0]
      expect(booking).toHaveProperty('slotUuid')
      expect(booking).toHaveProperty('eventUuid')
      expect(booking).toHaveProperty('eventName')
      expect(booking).toHaveProperty('description', 'Buvette')
      expect(booking).toHaveProperty('startTime')
      expect(booking).toHaveProperty('endTime')
      // camelCase strict : pas de snake_case qui aurait échappé à la conversion.
      expect(booking).not.toHaveProperty('slot_uuid')
      expect(booking).not.toHaveProperty('event_name')
    })

    it('AC6 — isolation user_id : chaque membre ne voit que ses bookings', async () => {
      const eventForMember = await createTestEvent('Event Member AC6')
      await attachUser(eventForMember, memberUserId)
      const slot1 = await createSlot(eventForMember, FUTURE())
      await createBooking(slot1, memberUserId)

      const eventForOther = await createTestEvent('Event Other AC6')
      await attachUser(eventForOther, otherMemberUserId)
      const slot2 = await createSlot(eventForOther, FUTURE())
      await createBooking(slot2, otherMemberUserId)

      const resAsMember = await request(testServer())
        .get('/api/me/slots')
        .set('Authorization', `Bearer ${memberToken}`)

      expect(resAsMember.status).toBe(200)
      expect(resAsMember.body.data.upcoming).toHaveLength(1)
      expect(resAsMember.body.data.upcoming[0].slotUuid).toBe(slot1)

      const resAsOther = await request(testServer())
        .get('/api/me/slots')
        .set('Authorization', `Bearer ${otherMemberToken}`)

      expect(resAsOther.status).toBe(200)
      expect(resAsOther.body.data.upcoming).toHaveLength(1)
      expect(resAsOther.body.data.upcoming[0].slotUuid).toBe(slot2)
    })

    it('AC2 — tri upcoming ASC', async () => {
      const eventId = await createTestEvent('Event Tri AC2')
      await attachUser(eventId, memberUserId)
      const f1 = await createSlot(eventId, new Date(Date.now() + 5 * 86400 * 1000))
      const f2 = await createSlot(eventId, new Date(Date.now() + 3 * 86400 * 1000))
      const f3 = await createSlot(eventId, new Date(Date.now() + 1 * 86400 * 1000))
      await createBooking(f1, memberUserId)
      await createBooking(f2, memberUserId)
      await createBooking(f3, memberUserId)

      const res = await request(testServer())
        .get('/api/me/slots')
        .set('Authorization', `Bearer ${memberToken}`)

      expect(res.status).toBe(200)
      expect(res.body.data.upcoming.map((b: { slotUuid: string }) => b.slotUuid)).toEqual([f3, f2, f1])
    })

    it('is_published — booking sur event dépublié EXCLU de upcoming', async () => {
      const eventId = await createTestEvent('Event Non Publié', { published: false })
      await attachUser(eventId, memberUserId)
      await createBooking(await createSlot(eventId, FUTURE()), memberUserId)

      const res = await request(testServer())
        .get('/api/me/slots')
        .set('Authorization', `Bearer ${memberToken}`)

      expect(res.status).toBe(200)
      expect(res.body.data.upcoming).toEqual([])
    })
  })
})
