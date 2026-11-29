import request from 'supertest'
import jwt from 'jsonwebtoken'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import { startsInExerciseSql } from '../../utils/orgTimezone'
import { reservationService } from '../../services/reservation.service'
import {
  seedHoursFixture,
  ABSENCES_MARKED_AT,
  EXPECTED_ACCOUNTABLE,
  EXPECTED_ALL_TIME_MINUTES,
  EXPECTED_BY_EXERCISE,
  type FixtureExercise,
  type FixtureSlot,
  type FixtureUser,
  type HoursFixture,
  type MemberHoursExpectation,
} from '../fixtures/hours-fixture'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

/**
 * Règle de calcul unique et protection des heures passées (story 27.2) :
 * vue `accountable_bookings`, appartenance à un exercice en heure de Paris,
 * total de Mon agenda, désinscription et déplacement d'un créneau terminé.
 *
 * Tout le jeu (`hours-fixture`) vit dans une transaction rollbackée par test.
 */
describe('Heures & présences — règle de calcul unique', () => {
  let fx: HoursFixture

  const tokenFor = (user: FixtureUser) =>
    jwt.sign({ userId: fx.users[user], role: user === 'bruno' ? 'admin' : 'user' }, JWT_SECRET, { expiresIn: '1h' })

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
        ['booking_id', 'duration_minutes', 'end_time', 'event_id', 'event_name', 'is_absent', 'slot_id', 'start_time', 'user_id'].sort(),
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

  describe('total de Mon agenda (GET /api/me/slots?exerciseId=)', () => {
    const getMySlots = (user: FixtureUser, exerciseId?: string) =>
      request(testServer())
        .get('/api/me/slots')
        .query(exerciseId === undefined ? {} : { exerciseId })
        .set('Authorization', `Bearer ${tokenFor(user)}`)

    /** `HoursTotal` attendu : heures arrondies à deux décimales, comme le serveur. */
    const hoursTotal = (minutes: number) => ({ minutes, hours: Math.round((minutes / 60) * 100) / 100 })
    const users = ['alice', 'bruno', 'chloe', 'denis'] as FixtureUser[]

    it.each(users)("sans exerciseId, résout l'exercice de référence (%s)", async (user) => {
      const res = await getMySlots(user)

      expect(res.status).toBe(200)
      expect(res.body.data.exercise).toMatchObject({ id: fx.exercises.y2526, name: '2025-2026', isReference: true })
      expect(res.body.data.totalRealized).toEqual(hoursTotal(EXPECTED_BY_EXERCISE.y2526[user]?.minutes ?? 0))
      expect(res.body.data).not.toHaveProperty('totalRealizedHours')
    })

    it.each(Object.keys(EXPECTED_BY_EXERCISE) as FixtureExercise[])(
      "avec exerciseId, compte les réservations qui commencent dans l'exercice %s",
      async (exercise) => {
        for (const user of users) {
          const res = await getMySlots(user, fx.exercises[exercise])

          expect(res.status).toBe(200)
          expect(res.body.data.exercise.id).toBe(fx.exercises[exercise])
          expect({ user, total: res.body.data.totalRealized }).toEqual({
            user,
            total: hoursTotal(EXPECTED_BY_EXERCISE[exercise][user]?.minutes ?? 0),
          })
        }
      },
    )

    it.each([
      ['aucune référence désignée', `UPDATE exercises SET is_reference = false`],
      ['aucun exercice', `DELETE FROM exercises`],
    ])('%s : total depuis le début, exercise null', async (_label, sql) => {
      await query(sql)

      for (const user of users) {
        const res = await getMySlots(user)

        expect(res.status).toBe(200)
        expect(res.body.data.exercise).toBeNull()
        expect({ user, total: res.body.data.totalRealized }).toEqual({
          user,
          total: hoursTotal(EXPECTED_ALL_TIME_MINUTES[user]),
        })
      }
    })

    it.each([
      ['inconnu', '00000000-0000-4000-8000-000000000000'],
      ['mal formé', 'pas-un-uuid'],
    ])('exerciseId %s : 404 EXERCISE_NOT_FOUND', async (_label, exerciseId) => {
      const res = await getMySlots('alice', exerciseId)

      expect(res.status).toBe(404)
      expect(res.body.code).toBe('EXERCISE_NOT_FOUND')
    })

    it("reste égal à l'ancienne formule pour des créneaux alignés à la minute", async () => {
      // L'ancienne formule ignorait les absences et les exercices : on lève
      // les absences et la référence pour comparer à périmètre égal
      // (multi-jours, passage de minuit, annulé, brouillon, en cours, à venir).
      await query(`UPDATE bookings SET is_absent = false WHERE user_id = ANY($1::uuid[])`, [Object.values(fx.users)])
      await query(`UPDATE exercises SET is_reference = false`)

      for (const user of Object.keys(fx.users) as FixtureUser[]) {
        const legacy = await query<{ minutes: number }>(
          `SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (s.end_time - s.start_time)) / 60), 0)::int AS minutes
           FROM bookings b
           JOIN slots s ON s.id = b.slot_id
           JOIN events e ON e.id = s.event_id
           WHERE b.user_id = $1 AND s.end_time < NOW() AND s.cancelled_at IS NULL AND e.is_published = true`,
          [fx.users[user]],
        )
        const res = await getMySlots(user)

        expect({ user, minutes: res.body.data.totalRealized.minutes }).toEqual({ user, minutes: legacy.rows[0].minutes })
      }
    })

    describe('statut des créneaux passés', () => {
      async function pastStatus(user: FixtureUser): Promise<Partial<Record<FixtureSlot, string>>> {
        const res = await getMySlots(user)
        expect(res.status).toBe(200)
        const bySlot: Partial<Record<FixtureSlot, string>> = {}
        for (const booking of res.body.data.past as Array<{ slotUuid: string; status: string }>) {
          const slot = (Object.keys(fx.slots) as FixtureSlot[]).find((key) => fx.slots[key] === booking.slotUuid)
          if (slot) bySlot[slot] = booking.status
        }
        return bySlot
      }

      it('signale l’absence, l’annulation, et laisse les autres actifs', async () => {
        expect(await pastStatus('alice')).toEqual({
          straddle: 'active',
          autumn: 'active',
          absence: 'absent',
          cancelled: 'cancelled',
          multiDay: 'active',
          lastDay2330: 'active',
          firstDayNext: 'active',
          ongoing: 'active',
        })
        expect(await pastStatus('chloe')).toEqual({ absence: 'absent' })
      })

      it('un créneau annulé reste « cancelled » même marqué absent (précédence cancelled > absent)', async () => {
        await query(`UPDATE bookings SET is_absent = true WHERE id = $1`, [fx.bookingId('alice', 'cancelled')])

        expect((await pastStatus('alice')).cancelled).toBe('cancelled')
      })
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
