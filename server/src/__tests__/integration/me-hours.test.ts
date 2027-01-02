import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import type { HoursImpact, MyHours, MyHoursItem } from '@timepick/shared'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import {
  seedHoursFixture,
  EXPECTED_ALL_TIME_BY_TYPE,
  EXPECTED_BY_TYPE,
  EXPECTED_PENDING_BY_TYPE,
  REJECTION_REASON,
  type FixtureExercise,
  type FixtureUser,
  type HoursFixture,
  type MinutesByType,
} from '../fixtures/hours-fixture'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

/**
 * `GET /api/me/hours` (story 29.3a, AD-4 / AD-5 / AD-8) et test NFR-HD1
 * serveur : mêmes totaux, par type, d'une surface à l'autre. Jeu partagé
 * `hours-fixture`, rollbacké par test.
 */
describe('GET /api/me/hours — heures du membre par type', () => {
  let fx: HoursFixture

  const tokenFor = (user: FixtureUser) =>
    jwt.sign({ ...sessionClaims(), userId: fx.users[user], role: user === 'bruno' ? 'admin' : 'user' }, JWT_SECRET, { expiresIn: '1h' })

  const getMyHours = (user: FixtureUser, exerciseId?: string) =>
    request(testServer())
      .get('/api/me/hours')
      .query(exerciseId === undefined ? {} : { exerciseId })
      .set('Authorization', `Bearer ${tokenFor(user)}`)

  const totalOf = (minutes: number) => ({ minutes, hours: Math.round((minutes / 60) * 100) / 100 })

  /** Totaux attendus : un élément par type du jeu, zéros compris, dans l'ordre des types. */
  const totalsOf = (minutes: MinutesByType = { default: 0, training: 0 }) => [
    { hourTypeId: fx.hourTypes.default, total: totalOf(minutes.default) },
    { hourTypeId: fx.hourTypes.training, total: totalOf(minutes.training) },
  ]

  const entryOf = (body: MyHours, id: string) =>
    body.items.find((item): item is Extract<MyHoursItem, { source: 'entry' }> => item.source === 'entry' && item.id === id)

  beforeEach(async () => {
    await startTestTransaction()
    fx = await seedHoursFixture()
  })

  afterEach(rollbackTestTransaction)

  it('exige une session', async () => {
    const res = await request(testServer()).get('/api/me/hours')
    expect(res.status).toBe(401)
  })

  const cases = (Object.keys(EXPECTED_BY_TYPE) as FixtureExercise[]).flatMap((exercise) =>
    (['alice', 'bruno', 'chloe', 'denis'] as FixtureUser[]).map((user) => [exercise, user] as const),
  )

  it.each(cases)('exercice %s, membre %s : un total par type existant, zéros compris, aucune somme', async (exercise, user) => {
    const res = await getMyHours(user, fx.exercises[exercise])

    expect(res.status).toBe(200)
    const body = res.body.data as MyHours
    expect(Object.keys(body).sort()).toEqual([
      'exercise',
      'hourTypes',
      'items',
      'pendingTotals',
      'totals',
      'unvalidatedEntries',
      'validationRequired',
    ])
    expect(body.exercise?.id).toBe(fx.exercises[exercise])
    expect(body.hourTypes.map((t) => t.id)).toEqual([fx.hourTypes.default, fx.hourTypes.training])
    expect(body.totals).toEqual(totalsOf(EXPECTED_BY_TYPE[exercise][user]))

    expect(body.pendingTotals).toEqual(totalsOf(EXPECTED_PENDING_BY_TYPE[exercise]?.[user]))

    // Les lignes non absentes somment, type par type, aux totaux de leur statut.
    for (const [status, totals] of [['validated', body.totals], ['pending', body.pendingTotals]] as const) {
      for (const { hourTypeId, total } of totals) {
        const minutes = body.items
          .filter((item) => item.hourTypeId === hourTypeId)
          .filter((item) => (item.source === 'booking' ? status === 'validated' && !item.isAbsent : item.status === status))
          .reduce((sum, item) => sum + item.durationMinutes, 0)
        expect(minutes).toBe(total.minutes)
      }
    }
  })

  it('déclarations en attente ou refusées : de tous les exercices et hors exercice, quel que soit l’exercice affiché', async () => {
    const alice = (await getMyHours('alice', fx.exercises.y2627)).body.data as MyHours
    expect(alice.items.map((item) => item.id)).toEqual([fx.bookingId('alice', 'firstDayNext')])
    expect(alice.unvalidatedEntries.map(({ id, status, rejectionReason }) => [id, status, rejectionReason])).toEqual([
      [fx.entries.rejected, 'rejected', REJECTION_REASON],
      [fx.entries.pending, 'pending', null],
      [fx.entries.pendingNoExercise, 'pending', null],
    ])
    expect(JSON.stringify(alice)).not.toContain('bruno')

    const denis = (await getMyHours('denis')).body.data as MyHours
    expect(denis.unvalidatedEntries.map(({ id }) => id)).toEqual([fx.entries.rejectedNoExercise])
  })

  it('lignes : créneaux comptables absences comprises et heures déclarées, du plus récent au plus ancien', async () => {
    const res = await getMyHours('chloe', fx.exercises.y2526)

    const body = res.body.data as MyHours
    expect(body.items).toEqual([
      {
        source: 'entry',
        id: fx.entries.lastDay2330,
        hourTypeId: fx.hourTypes.default,
        startTime: '2026-08-31T21:30:00.000Z',
        endTime: '2026-08-31T22:15:00.000Z',
        durationMinutes: 45,
        eventId: null,
        eventName: null,
        comment: null,
        status: 'validated',
        reviewedAt: null,
        rejectionReason: null,
        revision: 1,
        changedByAdmin: null,
      },
      {
        source: 'booking',
        id: fx.bookingId('chloe', 'absence'),
        hourTypeId: fx.hourTypes.default,
        startTime: '2026-01-10T09:00:00.000Z',
        endTime: '2026-01-10T12:30:00.000Z',
        durationMinutes: 210,
        eventId: fx.events.published,
        eventName: expect.stringContaining('Heures fixture publié'),
        isAbsent: true,
      },
    ])
  })

  it('heure ajoutée par un administrateur : changedByAdmin « created », sans identité', async () => {
    const res = await getMyHours('denis', fx.exercises.y2526)

    const entry = entryOf(res.body.data, fx.entries.byAdmin)
    expect(entry?.changedByAdmin).toEqual({ kind: 'created', at: expect.any(String) })
    expect(entry?.eventId).toBe(fx.events.published)
    const text = JSON.stringify(res.body)
    expect(text).not.toContain(fx.users.bruno)
    expect(text).not.toMatch(/createdBy|updatedBy|created_by|updated_by/)
  })

  it('heure modifiée par un administrateur : « modified », à la date de la modification', async () => {
    const res = await getMyHours('alice', fx.exercises.y2425)

    const entry = entryOf(res.body.data, fx.entries.modifiedByAdmin)
    const updated = await query<{ updated_at: Date }>(`SELECT updated_at FROM hour_entries WHERE id = $1`, [
      fx.entries.modifiedByAdmin,
    ])
    expect(entry?.changedByAdmin).toEqual({ kind: 'modified', at: updated.rows[0].updated_at.toISOString() })
    expect(JSON.stringify(res.body)).not.toContain(fx.users.bruno)
  })

  it.each(cases)(
    'NFR-HD1 : GET /api/admin/users/:id/hours sur l’exercice %s (membre %s) = mêmes exercice, totaux et lignes que /me/hours',
    async (exercise, user) => {
      const [mine, admin] = await Promise.all([
        getMyHours(user, fx.exercises[exercise]),
        request(testServer())
          .get(`/api/admin/users/${fx.users[user]}/hours`)
          .query({ exerciseId: fx.exercises[exercise] })
          .set('Authorization', `Bearer ${tokenFor('bruno')}`),
      ])

      expect(admin.status).toBe(200)
      expect(admin.body.data.exercise.id).toBe(fx.exercises[exercise])
      expect(admin.body.data.totals).toEqual(mine.body.data.totals)
      expect(admin.body.data.items.map((i: MyHoursItem) => i.id)).toEqual(mine.body.data.items.map((i: MyHoursItem) => i.id))
    },
  )

  it('GET /api/admin/users/:id/hours : exercice inconnu ou mal formé ⇒ 404 EXERCISE_NOT_FOUND', async () => {
    for (const exerciseId of ['00000000-0000-4000-8000-000000000000', 'x']) {
      const res = await request(testServer())
        .get(`/api/admin/users/${fx.users.alice}/hours`)
        .query({ exerciseId })
        .set('Authorization', `Bearer ${tokenFor('bruno')}`)
      expect([res.status, res.body.error.code]).toEqual([404, 'EXERCISE_NOT_FOUND'])
    }
  })

  it('heure déclarée par le membre lui-même : aucune trace', async () => {
    const res = await getMyHours('alice', fx.exercises.y2526)

    expect(entryOf(res.body.data, fx.entries.nextDay)?.changedByAdmin).toBeNull()
  })

  it('ajoutée par un administrateur puis modifiée en dernier par le membre : aucune trace ; commentaire restitué tel quel', async () => {
    const res = await getMyHours('denis', fx.exercises.y2526)

    const entry = entryOf(res.body.data, fx.entries.byAdminThenSelf)
    expect(entry?.changedByAdmin).toBeNull()
    expect(entry?.comment).toBe('Rangement de la salle ; « clés » rendues')
  })

  it('administrateur auteur supprimé : la mention reste (IS DISTINCT FROM)', async () => {
    await query(`DELETE FROM users WHERE id = $1`, [fx.users.bruno])

    const res = await getMyHours('denis', fx.exercises.y2526)

    expect(entryOf(res.body.data, fx.entries.byAdmin)?.changedByAdmin).toEqual({
      kind: 'created',
      at: expect.any(String),
    })
  })

  it('sans exerciseId, exercice de référence', async () => {
    const res = await getMyHours('alice')

    expect(res.body.data.exercise.id).toBe(fx.exercises.y2526)
    expect(res.body.data.totals).toEqual(totalsOf(EXPECTED_BY_TYPE.y2526.alice))
  })

  it.each([
    ['inconnu', '00000000-0000-4000-8000-000000000000'],
    ['mal formé', 'pas-un-uuid'],
  ])('exercice %s ⇒ 404 EXERCISE_NOT_FOUND', async (_label, exerciseId) => {
    const res = await getMyHours('alice', exerciseId)

    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('EXERCISE_NOT_FOUND')
  })

  it.each(Object.keys(EXPECTED_ALL_TIME_BY_TYPE) as FixtureUser[])(
    'NFR-HD1 — membre %s : impact de suppression = /api/me/hours depuis le début, type par type',
    async (user) => {
      // Sans exercice de référence, /api/me/hours compte depuis le début, comme l'impact.
      await query(`UPDATE exercises SET is_reference = false`)

      const me = (await getMyHours(user)).body.data as MyHours
      const impactRes = await request(testServer())
        .get('/api/admin/hours/impact')
        .query({ userIds: fx.users[user] })
        .set('Authorization', `Bearer ${tokenFor('bruno')}`)
      const impact = impactRes.body.data as HoursImpact

      expect(me.exercise).toBeNull()
      expect(me.hourTypes).toEqual(impact.hourTypes)
      expect(me.totals).toEqual(impact.realized)
      expect(me.totals).toEqual(totalsOf(EXPECTED_ALL_TIME_BY_TYPE[user]))
    },
  )
})
