import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import { startsInExerciseSql } from '../../utils/orgTimezone'
import { reservationService } from '../../services/reservation.service'
import {
  seedHoursFixture,
  ABSENCES_MARKED_AT,
  EXPECTED_ACCOUNTABLE,
  EXPECTED_BY_EXERCISE,
  type FixtureExercise,
  type FixtureUser,
  type HoursFixture,
  type MemberHoursExpectation,
} from '../fixtures/hours-fixture'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

/**
 * Règle de calcul unique et protection des heures passées (story 27.2) :
 * vue `accountable_bookings`, appartenance à un exercice en heure de Paris,
 * désinscription et déplacement d'un créneau terminé.
 *
 * Tout le jeu (`hours-fixture`) vit dans une transaction rollbackée par test.
 */
describe('Heures & présences — règle de calcul unique', () => {
  let fx: HoursFixture

  const tokenFor = (user: FixtureUser) =>
    jwt.sign({ ...sessionClaims(), userId: fx.users[user], role: user === 'bruno' ? 'admin' : 'user' }, JWT_SECRET, { expiresIn: '1h' })

  beforeEach(async () => {
    await startTestTransaction()
    fx = await seedHoursFixture()
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await rollbackTestTransaction()
  })

  describe('vue accountable_bookings', () => {
    async function fixtureRows() {
      const result = await query<Record<string, unknown>>(
        `SELECT * FROM accountable_bookings WHERE user_id = ANY($1::uuid[])`,
        [Object.values(fx.users)],
      )
      return result.rows
    }

    it('ne retient que les créneaux terminés, non annulés, d’un événement publié — absences comprises', async () => {
      const rows = await fixtureRows()

      const actual = rows.map((row) => row.booking_id).sort()
      const expected = EXPECTED_ACCOUNTABLE.map(([user, slot]) => fx.bookingId(user, slot)).sort()
      expect(actual).toEqual(expected)
    })

    it('expose exactement les colonnes du contrat, durée en minutes entières', async () => {
      const rows = await fixtureRows()
      const multiDay = rows.find((row) => row.booking_id === fx.bookingId('alice', 'multiDay'))

      expect(Object.keys(multiDay ?? {}).sort()).toEqual(
        ['booking_id', 'duration_minutes', 'end_time', 'event_id', 'event_name', 'hour_type_id', 'is_absent', 'slot_id', 'start_time', 'user_id'].sort(),
      )
      expect(multiDay).toMatchObject({ duration_minutes: 2040, is_absent: false, event_id: fx.events.published })
      const absent = rows.find((row) => row.booking_id === fx.bookingId('alice', 'absence'))
      expect(absent).toMatchObject({ duration_minutes: 210, is_absent: true })
    })

    it.each([
      ['45 min 30 s', '00:45:30', 46],
      ['45 min 29 s', '00:45:29', 45],
      ['44 min 30 s', '00:44:30', 45],
    ])('arrondit chaque créneau à la minute, demi au-dessus (%s → %i min)', async (_label, length, minutes) => {
      const slot = await query<{ id: string }>(
        `INSERT INTO slots (event_id, start_time, end_time, capacity)
         VALUES ($1, '2026-04-04T08:00:00Z', '2026-04-04T08:00:00Z'::timestamptz + $2::interval, 1) RETURNING id`,
        [fx.events.published, length],
      )
      await query('INSERT INTO bookings (slot_id, user_id) VALUES ($1, $2)', [slot.rows[0].id, fx.users.denis])

      const result = await query<{ duration_minutes: number }>(
        'SELECT duration_minutes FROM accountable_bookings WHERE slot_id = $1',
        [slot.rows[0].id],
      )
      expect(result.rows[0].duration_minutes).toBe(minutes)
    })

    it('donne, par exercice, les totaux attendus du jeu partagé', async () => {
      const exerciseKeys = Object.keys(EXPECTED_BY_EXERCISE) as FixtureExercise[]
      for (const exercise of exerciseKeys) {
        const result = await query<{ user_id: string; realized_slots: number; minutes: number; absences: number }>(
          `SELECT ab.user_id,
                  (COUNT(*) FILTER (WHERE NOT ab.is_absent))::int AS realized_slots,
                  COALESCE(SUM(ab.duration_minutes) FILTER (WHERE NOT ab.is_absent), 0)::int AS minutes,
                  (COUNT(*) FILTER (WHERE ab.is_absent))::int AS absences
           FROM accountable_bookings ab
           JOIN exercises x ON ${startsInExerciseSql('ab.start_time', 'x.starts_on', 'x.ends_on')}
           WHERE x.id = $1 AND ab.user_id = ANY($2::uuid[])
           GROUP BY ab.user_id`,
          [fx.exercises[exercise], Object.values(fx.users)],
        )

        const actual: Partial<Record<FixtureUser, MemberHoursExpectation>> = {}
        for (const row of result.rows) {
          const user = (Object.keys(fx.users) as FixtureUser[]).find((key) => fx.users[key] === row.user_id)!
          actual[user] = { realizedSlots: row.realized_slots, minutes: row.minutes, absences: row.absences }
        }
        expect({ exercise, totals: actual }).toEqual({ exercise, totals: EXPECTED_BY_EXERCISE[exercise] })
      }
    })
  })

  describe("appartenance à un exercice (heure de Paris, bornes incluses)", () => {
    // Instants UTC. Été : Paris = UTC+2 ; hiver : Paris = UTC+1.
    it.each([
      ['31/08/2026 23:30 Paris, dernier jour', '2026-08-31T21:30:00Z', '2025-09-01', '2026-08-31', true],
      ['01/09/2026 00:30 Paris, lendemain', '2026-08-31T22:30:00Z', '2025-09-01', '2026-08-31', false],
      ['01/09/2025 00:00 Paris, premier jour', '2025-08-31T22:00:00Z', '2025-09-01', '2026-08-31', true],
      ['31/08/2025 23:59:59 Paris, veille', '2025-08-31T21:59:59Z', '2025-09-01', '2026-08-31', false],
      ['01/01/2025 00:00 Paris (hiver), premier jour', '2024-12-31T23:00:00Z', '2025-01-01', '2025-12-31', true],
      ['31/12/2025 23:59:59 Paris (hiver), dernier jour', '2025-12-31T22:59:59Z', '2025-01-01', '2025-12-31', true],
      ['01/01/2026 00:00 Paris (hiver), lendemain', '2025-12-31T23:00:00Z', '2025-01-01', '2025-12-31', false],
    ])('%s → %s dans [%s, %s] : %s', async (_label, instant, startsOn, endsOn, inside) => {
      const result = await query<{ inside: boolean }>(
        `SELECT ${startsInExerciseSql('$1::timestamptz', '$2::date', '$3::date')} AS inside`,
        [instant, startsOn, endsOn],
      )
      expect(result.rows[0].inside).toBe(inside)
    })
  })

  describe("désinscription d'un créneau terminé", () => {
    async function bookingExists(id: string): Promise<boolean> {
      const result = await query('SELECT 1 FROM bookings WHERE id = $1', [id])
      return result.rowCount === 1
    }

    // Les trois chemins de désinscription membre, sur une réservation d'alice à un créneau terminé.
    const paths: Array<[string, (f: HoursFixture) => string]> = [
      ['DELETE /api/public/reservations/:id', (f) => `/api/public/reservations/${f.bookingId('alice', 'autumn')}`],
      ['DELETE /api/public/reservations/by-slot/:slotId', (f) => `/api/public/reservations/by-slot/${f.slots.autumn}`],
      ['DELETE /api/slots/book/:slotId', (f) => `/api/slots/book/${f.slots.autumn}`],
    ]

    it.each(paths)('%s → 409 SLOT_PAST, réservation conservée, aucun e-mail', async (_label, urlFor) => {
      const unregistrationEmail = jest.spyOn(reservationService, 'sendUnregistrationEmailAsync').mockResolvedValue()

      const res = await request(testServer()).delete(urlFor(fx)).set('Authorization', `Bearer ${tokenFor('alice')}`)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('SLOT_PAST')
      expect(res.body.error).toMatch(/^Ce créneau est terminé/)
      expect(await bookingExists(fx.bookingId('alice', 'autumn'))).toBe(true)
      expect(unregistrationEmail).not.toHaveBeenCalled()
    })

    it("refuse aussi d'effacer une absence marquée", async () => {
      const res = await request(testServer())
        .delete(`/api/public/reservations/by-slot/${fx.slots.absence}`)
        .set('Authorization', `Bearer ${tokenFor('alice')}`)

      expect(res.status).toBe(409)
      expect(await bookingExists(fx.bookingId('alice', 'absence'))).toBe(true)
    })

    it('accepte encore la désinscription d’un créneau en cours', async () => {
      const unregistrationEmail = jest.spyOn(reservationService, 'sendUnregistrationEmailAsync').mockResolvedValue()

      const res = await request(testServer())
        .delete(`/api/public/reservations/by-slot/${fx.slots.ongoing}`)
        .set('Authorization', `Bearer ${tokenFor('alice')}`)

      expect(res.status).toBe(200)
      expect(await bookingExists(fx.bookingId('alice', 'ongoing'))).toBe(false)
      expect(unregistrationEmail).toHaveBeenCalledWith(fx.slots.ongoing, fx.users.alice)
    })
  })

  describe("horaires d'un créneau terminé (PUT /api/admin/slots/:id)", () => {
    async function slotRow(id: string) {
      const result = await query<{ start_time: Date; end_time: Date; capacity: number; description: string | null }>(
        'SELECT start_time, end_time, capacity, description FROM slots WHERE id = $1',
        [id],
      )
      return result.rows[0]
    }

    const put = (slotId: string, body: Record<string, unknown>) =>
      request(testServer())
        .put(`/api/admin/slots/${slotId}`)
        .set('Authorization', `Bearer ${tokenFor('bruno')}`)
        .send({ notifyBookings: false, ...body })

    it.each([
      ['le début', { startTime: '2026-03-14T08:00:00.000Z', endTime: '2026-03-15T17:00:00.000Z' }],
      ['la fin', { startTime: '2026-03-14T07:00:00.000Z', endTime: '2026-03-15T18:00:00.000Z' }],
      ['la fin seule', { endTime: '2026-03-15T16:00:00.000Z' }],
    ])('refuse de changer %s : 409 SLOT_ENDED, créneau intact', async (_label, times) => {
      const before = await slotRow(fx.slots.multiDay)

      const res = await put(fx.slots.multiDay, { ...times, capacity: 7 })

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('SLOT_ENDED')
      expect(await slotRow(fx.slots.multiDay)).toEqual(before)
    })

    it('laisse modifier capacité et description quand le formulaire renvoie les mêmes horaires', async () => {
      const res = await put(fx.slots.multiDay, {
        startTime: '2026-03-14T07:00:00.000Z',
        endTime: '2026-03-15T17:00:00.000Z',
        capacity: 7,
        description: 'Week-end de chantier',
      })

      expect(res.status).toBe(200)
      expect(await slotRow(fx.slots.multiDay)).toMatchObject({ capacity: 7, description: 'Week-end de chantier' })
    })

    it("laisse déplacer la fin d'un créneau en cours", async () => {
      const newEnd = new Date(Date.now() + 3 * 3600 * 1000).toISOString()

      const res = await put(fx.slots.ongoing, { endTime: newEnd })

      expect(res.status).toBe(200)
      expect((await slotRow(fx.slots.ongoing)).end_time.toISOString()).toBe(newEnd)
    })
  })

  describe('colonnes de présence', () => {
    it('une réservation est présente par défaut, sans auteur ni date', async () => {
      const result = await query(
        'SELECT is_absent, attendance_changed_at, attendance_changed_by FROM bookings WHERE id = $1',
        [fx.bookingId('bruno', 'autumn')],
      )
      expect(result.rows[0]).toEqual({ is_absent: false, attendance_changed_at: null, attendance_changed_by: null })
    })

    it("supprimer le compte de l'auteur conserve l'absence et sa date, sans auteur", async () => {
      await query('DELETE FROM users WHERE id = $1', [fx.users.bruno])

      const result = await query<{ is_absent: boolean; attendance_changed_at: Date; attendance_changed_by: string | null }>(
        'SELECT is_absent, attendance_changed_at, attendance_changed_by FROM bookings WHERE id = $1',
        [fx.bookingId('alice', 'absence')],
      )
      expect(result.rows[0].is_absent).toBe(true)
      expect(result.rows[0].attendance_changed_at.toISOString()).toBe(ABSENCES_MARKED_AT)
      expect(result.rows[0].attendance_changed_by).toBeNull()
    })
  })
})
