import { setImmediate as flushCallbacks } from 'timers/promises'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import type { AdminRosterEntry, AttendanceResult, HoursTable, Slot } from '@timepick/shared'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import * as attendanceService from '../../services/attendance.service'
import * as emailSendService from '../../services/email-send.service'
import {
  seedHoursFixture,
  ABSENCES_MARKED_AT,
  EXPECTED_BY_EXERCISE,
  EXPECTED_TABLE,
  type FixtureSlot,
  type FixtureUser,
  type HoursFixture,
} from '../fixtures/hours-fixture'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

const NOT_ACCOUNTABLE_MESSAGE =
  "Cette réservation ne compte pas dans les heures : son créneau n'est pas terminé, a été annulé, ou son événement n'est pas publié. Rechargez la page pour voir son état actuel."

/**
 * Marquage de présence (story 27.5) : `PUT /api/admin/bookings/:id/attendance`,
 * roster admin (`GET /api/admin/events/:eventId/slots`) et non-fuite de la
 * présence vers la surface membre (`GET /api/slots`).
 */
describe('Présence des inscrits — marquage admin', () => {
  let fx: HoursFixture
  /** Second administrateur, auteur des actions de ce fichier (bruno est l'auteur du jeu). */
  let carole: string

  const sign = (userId: string, role: 'admin' | 'user') => jwt.sign({ ...sessionClaims(), userId, role }, JWT_SECRET, { expiresIn: '1h' })
  const tokenFor = (user: FixtureUser) => sign(fx.users[user], user === 'bruno' ? 'admin' : 'user')

  const putAttendance = (bookingId: string, body: unknown, token = sign(carole, 'admin')) =>
    request(testServer())
      .put(`/api/admin/bookings/${bookingId}/attendance`)
      .set('Authorization', `Bearer ${token}`)
      .send(body as object)

  async function attendanceRow(bookingId: string) {
    const result = await query<{ is_absent: boolean; attendance_changed_at: Date | null; attendance_changed_by: string | null }>(
      'SELECT is_absent, attendance_changed_at, attendance_changed_by FROM bookings WHERE id = $1',
      [bookingId],
    )
    return result.rows[0]
  }

  async function transactionNow(): Promise<string> {
    const result = await query<{ now: Date }>('SELECT NOW() AS now')
    return result.rows[0].now.toISOString()
  }

  /** Ligne d'alice dans le tableau 2025-2026 ; ses réservations y sont toutes du type par défaut. */
  async function aliceY2526() {
    const res = await request(testServer())
      .get('/api/admin/hours')
      .query({ exerciseId: fx.exercises.y2526 })
      .set('Authorization', `Bearer ${tokenFor('bruno')}`)
    const row = (res.body.data as HoursTable).rows.find((r) => r.userId === fx.users.alice)
    const minutes = row?.totals.find((t) => t.hourTypeId === fx.hourTypes.default)?.total.minutes
    return { realizedSlots: row?.realizedSlots, minutes, absences: row?.absences }
  }

  /** Minutes du type par défaut d'alice hors réservations (ses heures déclarées), déduites du jeu. */
  const ALICE_Y2526_DEFAULT_ENTRIES =
    EXPECTED_TABLE.y2526.alice!.byType.default - EXPECTED_BY_EXERCISE.y2526.alice!.minutes

  /**
   * L'envoi réel est remplacé partout dans ce bloc : il part hors de la
   * réponse, et ne doit ni sortir de la transaction de test ni survivre au test.
   */
  let sendAttendanceEmail: jest.SpyInstance

  beforeEach(async () => {
    sendAttendanceEmail = jest.spyOn(emailSendService, 'sendAttendanceEmail').mockResolvedValue(true)
    await startTestTransaction()
    fx = await seedHoursFixture()
    const inserted = await query<{ id: string }>(
      `INSERT INTO users (email, first_name, last_name, role) VALUES ($1, 'Carole', 'Admin', 'admin') RETURNING id`,
      [`attendance-carole-${Date.now()}@example.com`],
    )
    carole = inserted.rows[0].id
  })

  afterEach(async () => {
    await rollbackTestTransaction()
    jest.restoreAllMocks()
  })

  describe('PUT /api/admin/bookings/:id/attendance', () => {
    it("marque absent : une écriture, auteur et date enregistrés, heures retirées du tableau", async () => {
      const bookingId = fx.bookingId('alice', 'autumn')

      const res = await putAttendance(bookingId, { absent: true })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual({ bookingId, isAbsent: true, changed: true })
      expect(await attendanceRow(bookingId)).toEqual({
        is_absent: true,
        attendance_changed_at: new Date(await transactionNow()),
        attendance_changed_by: carole,
      })
      const expected = EXPECTED_BY_EXERCISE.y2526.alice!
      expect(await aliceY2526()).toEqual({
        realizedSlots: expected.realizedSlots - 1,
        minutes: expected.minutes + ALICE_Y2526_DEFAULT_ENTRIES - 150,
        absences: expected.absences + 1,
      })
    })

    it("rétablit la présence : l'auteur devient celui du rétablissement, les heures reviennent", async () => {
      const bookingId = fx.bookingId('alice', 'absence')

      const res = await putAttendance(bookingId, { absent: false })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual({ bookingId, isAbsent: false, changed: true })
      expect(await attendanceRow(bookingId)).toMatchObject({ is_absent: false, attendance_changed_by: carole })
      const expected = EXPECTED_BY_EXERCISE.y2526.alice!
      expect(await aliceY2526()).toEqual({
        realizedSlots: expected.realizedSlots + 1,
        minutes: expected.minutes + ALICE_Y2526_DEFAULT_ENTRIES + 210,
        absences: expected.absences - 1,
      })
    })

    it.each([
      ['absente, marquée absente', 'absence' as FixtureSlot, true],
      ['présente, rétablie', 'autumn' as FixtureSlot, false],
    ])("état déjà demandé (%s) : 200 sans écriture, auteur et date d'origine conservés", async (_label, slot, absent) => {
      const bookingId = fx.bookingId('alice', slot)
      const before = await attendanceRow(bookingId)

      const res = await putAttendance(bookingId, { absent })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual({ bookingId, isAbsent: absent, changed: false })
      expect(await attendanceRow(bookingId)).toEqual(before)
    })

    it("l'absence du jeu garde sa date de marquage quand on la redemande", async () => {
      await putAttendance(fx.bookingId('alice', 'absence'), { absent: true })

      const row = await attendanceRow(fx.bookingId('alice', 'absence'))
      expect(row.attendance_changed_at?.toISOString()).toBe(ABSENCES_MARKED_AT)
      expect(row.attendance_changed_by).toBe(fx.users.bruno)
    })

    it.each([
      ['à venir', 'upcoming'],
      ['en cours', 'ongoing'],
      ['annulé', 'cancelled'],
      ["d'un événement non publié", 'draft'],
    ] as Array<[string, FixtureSlot]>)(
      'créneau %s : 409 BOOKING_NOT_ACCOUNTABLE dans les deux sens, réservation intacte',
      async (_label, slot) => {
        const bookingId = fx.bookingId('alice', slot)
        const before = await attendanceRow(bookingId)

        for (const absent of [true, false]) {
          const res = await putAttendance(bookingId, { absent })

          expect(res.status).toBe(409)
          expect(res.body.error).toEqual({ code: 'BOOKING_NOT_ACCOUNTABLE', message: NOT_ACCOUNTABLE_MESSAGE })
        }
        expect(await attendanceRow(bookingId)).toEqual(before)
      },
    )

    it.each([
      ['inconnue', '00000000-0000-4000-8000-000000000000'],
      ['mal formée', 'pas-un-uuid'],
    ])('réservation %s : 404 BOOKING_NOT_FOUND', async (_label, bookingId) => {
      const res = await putAttendance(bookingId, { absent: true })

      expect(res.status).toBe(404)
      expect(res.body.error.code).toBe('BOOKING_NOT_FOUND')
    })

    it.each([[{}], [{ absent: 'oui' }], [{ absent: null }]])('corps %j : 400 VALIDATION_ERROR, rien écrit', async (body) => {
      const bookingId = fx.bookingId('alice', 'autumn')

      const res = await putAttendance(bookingId, body)

      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
      expect((await attendanceRow(bookingId)).is_absent).toBe(false)
    })

    it('refuse un membre (403), rien écrit', async () => {
      const bookingId = fx.bookingId('alice', 'autumn')

      const res = await putAttendance(bookingId, { absent: true }, tokenFor('alice'))

      expect(res.status).toBe(403)
      expect((await attendanceRow(bookingId)).is_absent).toBe(false)
    })
  })

  /**
   * E-mail au membre (story 27.6, AD-6). Le COMMIT n'est pas observable ici
   * (`withTransaction` réutilise la transaction de test) : on observe l'appel
   * au service d'envoi, que `setAttendance` ne fait qu'après le retour de
   * `withTransaction`.
   */
  describe('e-mail au membre', () => {
    async function recipientOf(user: FixtureUser) {
      const result = await query<{ email: string }>('SELECT email FROM users WHERE id = $1', [fx.users[user]])
      return result.rows[0].email
    }

    async function publishedEventName() {
      const result = await query<{ name: string }>('SELECT name FROM events WHERE id = $1', [fx.events.published])
      return result.rows[0].name
    }

    it("marquage : un e-mail d'absence, créneau en heure de Paris (été)", async () => {
      const res = await putAttendance(fx.bookingId('alice', 'autumn'), { absent: true })

      expect(res.status).toBe(200)
      expect(sendAttendanceEmail).toHaveBeenCalledTimes(1)
      expect(sendAttendanceEmail).toHaveBeenCalledWith({
        absent: true,
        userEmail: await recipientOf('alice'),
        userFirstName: 'alice',
        userLastName: 'Fixture',
        eventName: await publishedEventName(),
        slotDate: '04/10/2025',
        slotTime: '10:00 → 12:30',
      })
    })

    it('rétablissement : un e-mail de correction, créneau en heure de Paris (hiver)', async () => {
      const res = await putAttendance(fx.bookingId('chloe', 'absence'), { absent: false })

      expect(res.status).toBe(200)
      expect(sendAttendanceEmail).toHaveBeenCalledTimes(1)
      expect(sendAttendanceEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          absent: false,
          userEmail: await recipientOf('chloe'),
          slotDate: '10/01/2026',
          slotTime: '10:00 → 13:30',
        }),
      )
    })

    it.each([
      ['23:30 le dernier jour, passe minuit', 'lastDay2330', 'du 31/08/2026 au 01/09/2026', '23:30 → 00:30'],
      ['multi-jours', 'multiDay', 'du 14/03/2026 au 15/03/2026', '08:00 → 18:00'],
    ] as Array<[string, FixtureSlot, string, string]>)(
      'créneau %s : dates en heure de Paris quel que soit le fuseau de la session',
      async (_label, slot, slotDate, slotTime) => {
        // Le fuseau de la session ne doit rien changer : le formatage cite celui de l'organisation.
        await query("SET LOCAL TIME ZONE 'America/New_York'")

        await putAttendance(fx.bookingId('alice', slot), { absent: true })

        expect(sendAttendanceEmail).toHaveBeenCalledWith(expect.objectContaining({ slotDate, slotTime }))
      },
    )

    it.each([
      ['absente, marquée absente', 'absence' as FixtureSlot, true],
      ['présente, rétablie', 'autumn' as FixtureSlot, false],
    ])('état déjà demandé (%s) : aucun e-mail', async (_label, slot, absent) => {
      const res = await putAttendance(fx.bookingId('alice', slot), { absent })

      expect(res.body.data.changed).toBe(false)
      expect(sendAttendanceEmail).not.toHaveBeenCalled()
    })

    it('réservation non comptable (409) : aucun e-mail', async () => {
      const res = await putAttendance(fx.bookingId('alice', 'upcoming'), { absent: true })

      expect(res.status).toBe(409)
      expect(sendAttendanceEmail).not.toHaveBeenCalled()
    })

    it.each([
      ['le service lève', () => sendAttendanceEmail.mockRejectedValue(new Error('smtp down'))],
      ['le service renvoie false', () => sendAttendanceEmail.mockResolvedValue(false)],
    ])("échec d'envoi (%s) : journalisé, marquage conservé, réponse inchangée", async (_label, failSend) => {
      failSend()
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
      const bookingId = fx.bookingId('alice', 'autumn')

      const res = await putAttendance(bookingId, { absent: true })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual({ bookingId, isAbsent: true, changed: true })
      expect((await attendanceRow(bookingId)).is_absent).toBe(true)
      await flushCallbacks()
      expect(consoleError).toHaveBeenCalledWith(
        '[Attendance] E-mail de présence non envoyé :',
        expect.objectContaining({ bookingId, absent: true }),
      )
    })
  })

  describe('roster admin (GET /api/admin/events/:eventId/slots)', () => {
    async function rosterOf(slot: FixtureSlot, event: 'published' | 'draft' = 'published') {
      const res = await request(testServer())
        .get(`/api/admin/events/${fx.events[event]}/slots`)
        .set('Authorization', `Bearer ${sign(carole, 'admin')}`)
      expect(res.status).toBe(200)
      const found = (res.body.data as Slot[]).find((s) => s.id === fx.slots[slot])
      return found?.roster ?? []
    }

    const entryOf = (roster: AdminRosterEntry[], user: FixtureUser) => roster.find((e) => e.userId === fx.users[user])

    it("porte présence, auteur et date de la dernière action, et l'état comptable", async () => {
      const roster = await rosterOf('absence')

      expect(entryOf(roster, 'alice')).toEqual({
        bookingId: fx.bookingId('alice', 'absence'),
        userId: fx.users.alice,
        name: 'alice Fixture',
        isAbsent: true,
        isAccountable: true,
        attendanceChangedAt: expect.any(String),
        attendanceChangedBy: { id: fx.users.bruno, name: 'bruno Fixture' },
        adminBookedAt: null,
        adminBookedBy: null,
      })
      expect(new Date(entryOf(roster, 'alice')!.attendanceChangedAt!).toISOString()).toBe(ABSENCES_MARKED_AT)
    })

    it('un inscrit jamais marqué est présent, sans auteur ni date', async () => {
      expect(entryOf(await rosterOf('autumn'), 'bruno')).toMatchObject({
        isAbsent: false,
        isAccountable: true,
        attendanceChangedAt: null,
        attendanceChangedBy: null,
      })
    })

    it.each([
      ['à venir', 'upcoming', 'published'],
      ['en cours', 'ongoing', 'published'],
      ['annulé', 'cancelled', 'published'],
      ["d'un événement non publié", 'draft', 'draft'],
    ] as Array<[string, FixtureSlot, 'published' | 'draft']>)('créneau %s : non comptable', async (_label, slot, event) => {
      expect(entryOf(await rosterOf(slot, event), 'alice')?.isAccountable).toBe(false)
    })

    it("auteur supprimé : l'absence garde sa date, l'auteur devient null", async () => {
      await query('DELETE FROM users WHERE id = $1', [fx.users.bruno])

      const entry = entryOf(await rosterOf('absence'), 'alice')
      expect(entry).toMatchObject({ isAbsent: true, attendanceChangedBy: null })
      expect(new Date(entry!.attendanceChangedAt!).toISOString()).toBe(ABSENCES_MARKED_AT)
    })

    it('reflète un marquage fait par la route de présence', async () => {
      await putAttendance(fx.bookingId('bruno', 'autumn'), { absent: true })

      expect(entryOf(await rosterOf('autumn'), 'bruno')).toMatchObject({
        isAbsent: true,
        attendanceChangedBy: { id: carole, name: 'Carole Admin' },
      })
    })
  })

  describe('non-fuite vers la surface membre (GET /api/slots, GET /api/me/hours)', () => {
    it("ne contient ni présence, ni auteur, ni roster — même pour l'inscrit absent", async () => {
      await query('INSERT INTO event_users (event_id, user_id) VALUES ($1, $2)', [fx.events.published, fx.users.alice])

      const res = await request(testServer())
        .get('/api/slots')
        .query({ eventId: fx.events.published })
        .set('Authorization', `Bearer ${tokenFor('alice')}`)

      expect(res.status).toBe(200)
      // La réponse porte bien les inscrits du créneau où alice est absente :
      // l'absence de données de présence n'est pas l'absence de données tout court.
      const absenceSlot = (res.body as Slot[]).find((s) => s.id === fx.slots.absence)
      expect(absenceSlot?.volunteers?.map((v) => v.id).sort()).toEqual([fx.users.alice, fx.users.chloe].sort())
      const serialized = JSON.stringify(res.body)
      for (const key of ['roster', 'isAbsent', 'is_absent', 'isAccountable', 'attendance', 'bookingId']) {
        expect(serialized).not.toContain(key)
      }
    })

    it("Mes heures montre l'absence au membre, jamais son auteur ni le roster", async () => {
      // Exercice de référence y2526 : la réservation absente (janvier 2026) y figure.
      const res = await request(testServer()).get('/api/me/hours').set('Authorization', `Bearer ${tokenFor('alice')}`)

      expect(res.status).toBe(200)
      // Le membre voit sa propre absence (FR73) : seul `isAbsent` sort, sur sa ligne.
      const absence = (res.body.data.items as Array<{ id: string; source: string; isAbsent?: boolean }>).find(
        (item) => item.source === 'booking' && item.id === fx.bookingId('alice', 'absence'),
      )
      expect(absence?.isAbsent).toBe(true)
      const serialized = JSON.stringify(res.body)
      for (const key of [
        'roster',
        'attendanceChangedBy',
        'attendance_changed_by',
        'attendanceChangedAt',
        'attendance_changed_at',
        'isAccountable',
      ]) {
        expect(serialized).not.toContain(key)
      }
      // L'auteur du marquage (bruno) n'apparaît sous aucune forme.
      expect(serialized).not.toContain(fx.users.bruno)
      expect(serialized).not.toContain('bruno')
    })
  })
})

/**
 * Concurrence réelle : hors transaction de test, chaque appel ouvre sa propre
 * connexion (`withTransaction` sur le pool), comme deux administrateurs. Le
 * verrou de ligne fait attendre les suivants, qui relisent l'état déjà écrit :
 * un seul `changed: true`, les autres `changed: false`, jamais un 409. Sans le
 * verrou, un appel qui a lu l'état d'origine trouve l'UPDATE vide et refuse
 * à tort une réservation pourtant comptable. Données committées, nettoyées en
 * fin de bloc.
 */
describe('Présence des inscrits — marquages simultanés', () => {
  // Sous la taille du pool de test (10) : tous les appels tiennent une connexion en même temps.
  const CONCURRENT_CALLS = 8
  const suffix = `${Date.now()}`
  let adminIds: string[] = []
  let memberId: string
  let eventId: string
  let bookingId: string

  beforeAll(async () => {
    const users = await query<{ id: string; role: 'admin' | 'user' }>(
      `INSERT INTO users (email, first_name, role)
       SELECT 'attendance-race-' || i || '-' || $1 || '@example.com', 'Race', CASE WHEN i = 0 THEN 'user' ELSE 'admin' END
       FROM generate_series(0, $2::int) AS i
       RETURNING id, role`,
      [suffix, CONCURRENT_CALLS],
    )
    memberId = users.rows.find((r) => r.role === 'user')!.id
    adminIds = users.rows.filter((r) => r.role === 'admin').map((r) => r.id)
    eventId = (await query<{ id: string }>(
      `INSERT INTO events (name, is_published) VALUES ($1, true) RETURNING id`,
      [`Présence concurrente ${suffix}`],
    )).rows[0].id
    const slotId = (await query<{ id: string }>(
      `INSERT INTO slots (event_id, start_time, end_time, capacity)
       VALUES ($1, NOW() - interval '3 hours', NOW() - interval '1 hour', 2) RETURNING id`,
      [eventId],
    )).rows[0].id
    bookingId = (await query<{ id: string }>(
      `INSERT INTO bookings (slot_id, user_id) VALUES ($1, $2) RETURNING id`,
      [slotId, memberId],
    )).rows[0].id
  })

  let sendAttendanceEmail: jest.SpyInstance

  beforeEach(() => {
    sendAttendanceEmail = jest.spyOn(emailSendService, 'sendAttendanceEmail').mockResolvedValue(true)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await query(`DELETE FROM bookings WHERE id = $1`, [bookingId])
    await query(`DELETE FROM slots WHERE event_id = $1`, [eventId])
    await query(`DELETE FROM events WHERE id = $1`, [eventId])
    await query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[memberId, ...adminIds]])
  })

  // L'entrelacement fautif (lecture avant le commit d'un autre) n'est pas
  // garanti à chaque rafale : plusieurs rafales alternées rendent sa détection
  // quasi certaine si le verrou disparaît. Avec le verrou, chaque rafale passe.
  it.each([[true], [false], [true], [false]])(
    'rafale absent=%s : un seul marquage écrit, les autres constatent l’état sans erreur',
    async (absent) => {
      const results = await Promise.allSettled(
        adminIds.map((adminId) => attendanceService.setAttendance(bookingId, absent, adminId)),
      )

      expect(results.filter((r) => r.status === 'rejected')).toEqual([])
      const changed = results.map((r) => (r as PromiseFulfilledResult<AttendanceResult>).value.changed)
      expect(changed.filter(Boolean)).toHaveLength(1)
      const row = await query<{ is_absent: boolean; attendance_changed_by: string }>(
        `SELECT is_absent, attendance_changed_by FROM bookings WHERE id = $1`,
        [bookingId],
      )
      expect(row.rows[0].is_absent).toBe(absent)
      // L'auteur enregistré est celui de l'unique écriture.
      expect(row.rows[0].attendance_changed_by).toBe(adminIds[changed.indexOf(true)])
      // L'unique écriture donne l'unique e-mail.
      expect(sendAttendanceEmail).toHaveBeenCalledTimes(1)
      expect(sendAttendanceEmail).toHaveBeenCalledWith(expect.objectContaining({ absent }))
    },
  )
})
