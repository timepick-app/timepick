import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import {
  DEFAULT_ORG_TIMEZONE,
  exerciseEndedSql,
  orgDateTimeTextSql,
  orgSlotEmailDateSql,
  orgSlotEmailTimeSql,
  setOrgTimezone,
  startsInExerciseSql,
} from '../../utils/orgTimezone'
import { exerciseColumns, exerciseNotFound } from '../../services/exercises.service'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

/**
 * Exercices (heures & présences, story 27.1) :
 * `GET/POST/PUT/DELETE /api/admin/exercises`, `PUT /api/admin/exercises/:id/reference`,
 * `GET /api/me/exercises`.
 *
 * Users créés en beforeAll (persistants) ; exercices créés dans une transaction
 * rollbackée après chaque test.
 */
describe('Exercises API', () => {
  let adminToken: string
  let memberToken: string

  async function createTestUser(role: 'admin' | 'user'): Promise<string> {
    const suffix = `${Date.now()}-${Math.random().toString(36).substring(7)}`
    const result = await query<{ id: string }>(
      `INSERT INTO users (email, first_name, role) VALUES ($1, $2, $3) RETURNING id`,
      [`test-exercises-${role}-${suffix}@example.com`, 'Test', role],
    )
    return result.rows[0].id
  }

  const sign = (userId: string, role: string) => jwt.sign({ ...sessionClaims(), userId, role }, JWT_SECRET, { expiresIn: '1h' })

  /** Date civile `YYYY-MM-DD` du jour en heure de Paris, décalée de `offsetDays`. */
  function parisDate(offsetDays: number): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
    const [y, m, d] = parts.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10)
  }

  async function createExercise(body: Record<string, unknown>) {
    return request(testServer())
      .post('/api/admin/exercises')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(body)
  }

  async function references(): Promise<string[]> {
    const result = await query<{ id: string }>(`SELECT id FROM exercises WHERE is_reference`)
    return result.rows.map((row) => row.id)
  }

  beforeAll(async () => {
    adminToken = sign(await createTestUser('admin'), 'admin')
    memberToken = sign(await createTestUser('user'), 'user')
  })

  afterAll(async () => {
    await query(`DELETE FROM users WHERE email LIKE 'test-exercises-%'`)
  })

  beforeEach(async () => {
    await startTestTransaction()
    await query('DELETE FROM exercises')
  })

  afterEach(async () => {
    await rollbackTestTransaction()
  })

  describe('création et validation', () => {
    it('crée un exercice et renvoie les dates en chaînes YYYY-MM-DD inchangées', async () => {
      const res = await createExercise({ name: '  2025-2026  ', startsOn: '2025-09-01', endsOn: '2026-08-31' })

      expect(res.status).toBe(201)
      expect(res.body.data).toEqual({
        id: expect.any(String),
        name: '2025-2026',
        startsOn: '2025-09-01',
        endsOn: '2026-08-31',
        isReference: false,
        isEnded: expect.any(Boolean),
      })
    })

    it("accepte un exercice d'un seul jour", async () => {
      const res = await createExercise({ name: 'AG', startsOn: '2026-06-15', endsOn: '2026-06-15' })
      expect(res.status).toBe(201)
    })

    it('refuse une fin antérieure au début avec un message lisible', async () => {
      const res = await createExercise({ name: 'Inversé', startsOn: '2026-06-15', endsOn: '2026-06-14' })

      expect(res.status).toBe(400)
      expect(res.body.error).toEqual({
        code: 'VALIDATION_ERROR',
        message: 'La date de fin doit être égale ou postérieure à la date de début',
      })
    })

    it.each([
      ['date inexistante', { name: 'X', startsOn: '2026-02-30', endsOn: '2026-03-01' }],
      ['date ISO avec heure', { name: 'X', startsOn: '2026-01-01T00:00:00Z', endsOn: '2026-03-01' }],
      ['nom vide', { name: '   ', startsOn: '2026-01-01', endsOn: '2026-03-01' }],
    ])('refuse un corps invalide (%s)', async (_label, body) => {
      const res = await createExercise(body)
      expect(res.status).toBe(400)
      expect(await query('SELECT 1 FROM exercises')).toHaveProperty('rowCount', 0)
    })

    it('accepte des exercices qui se chevauchent et les liste du plus récent au plus ancien', async () => {
      expect((await createExercise({ name: 'Ancien', startsOn: '2024-09-01', endsOn: '2025-08-31' })).status).toBe(201)
      expect((await createExercise({ name: 'T1', startsOn: '2025-09-01', endsOn: '2025-12-31' })).status).toBe(201)
      expect((await createExercise({ name: 'Annuel', startsOn: '2025-09-01', endsOn: '2026-08-31' })).status).toBe(201)

      const list = await request(testServer()).get('/api/admin/exercises').set('Authorization', `Bearer ${adminToken}`)
      expect(list.status).toBe(200)
      expect(list.body.data.map((e: { name: string }) => e.name)).toEqual(['Annuel', 'T1', 'Ancien'])
    })
  })

  describe('exercice terminé (heure de Paris)', () => {
    it("n'est pas terminé tant que son dernier jour n'est pas écoulé", async () => {
      const res = await createExercise({ name: 'En cours', startsOn: parisDate(-30), endsOn: parisDate(0) })
      expect(res.body.data.isEnded).toBe(false)
    })

    it('est terminé dès le lendemain de son dernier jour', async () => {
      const res = await createExercise({ name: 'Fini', startsOn: parisDate(-30), endsOn: parisDate(-1) })
      expect(res.body.data.isEnded).toBe(true)
    })

    // Instants fixes : la frontière est minuit HEURE DE PARIS du lendemain du
    // dernier jour, quel que soit le fuseau du process ou de la session.
    it.each([
      ['été (UTC+2)', '2026-06-30', '2026-06-30T21:59:59Z', false],
      ['été (UTC+2)', '2026-06-30', '2026-06-30T22:00:00Z', true],
      ['hiver (UTC+1)', '2026-12-31', '2026-12-31T22:59:59Z', false],
      ['hiver (UTC+1)', '2026-12-31', '2026-12-31T23:00:00Z', true],
    ])('frontière de minuit à Paris en %s : fin %s, instant %s → terminé = %s', async (_season, endsOn, now, ended) => {
      const result = await query<{ ended: boolean }>(
        `SELECT ${exerciseEndedSql('$1::date', '$2::timestamptz')} AS ended`,
        [endsOn, now],
      )
      expect(result.rows[0].ended).toBe(ended)
    })
  })

  // Story 28.1 : fuseau réglé par la fonction du service. Toronto passe à
  // l'heure d'été le 08/03/2026 (UTC−5 → UTC−4) et en revient le 01/11/2026.
  describe('bornes et formats SQL dans le fuseau réglé (America/Toronto)', () => {
    beforeEach(() => setOrgTimezone('America/Toronto'))
    afterEach(() => setOrgTimezone(DEFAULT_ORG_TIMEZONE))

    it('les colonnes d’exercice du service suivent le fuseau posé, pas celui de l’import', () => {
      expect(exerciseColumns()).toContain("AT TIME ZONE 'America/Toronto'")
      setOrgTimezone(DEFAULT_ORG_TIMEZONE)
      expect(exerciseColumns()).toContain("AT TIME ZONE 'Europe/Paris'")
    })

    it.each([
      ["veille de l'heure d'été", '2026-03-07', '2026-03-08T04:59:59Z', false],
      ["veille de l'heure d'été", '2026-03-07', '2026-03-08T05:00:00Z', true],
      ["jour de l'heure d'été", '2026-03-08', '2026-03-09T03:59:59Z', false],
      ["jour de l'heure d'été", '2026-03-08', '2026-03-09T04:00:00Z', true],
      ["veille du retour à l'heure d'hiver", '2026-10-31', '2026-11-01T03:59:59Z', false],
      ["veille du retour à l'heure d'hiver", '2026-10-31', '2026-11-01T04:00:00Z', true],
      ["jour du retour à l'heure d'hiver", '2026-11-01', '2026-11-02T04:59:59Z', false],
      ["jour du retour à l'heure d'hiver", '2026-11-01', '2026-11-02T05:00:00Z', true],
    ])('exercice terminé, %s : fin %s, instant %s → terminé = %s', async (_label, endsOn, now, ended) => {
      const result = await query<{ ended: boolean }>(
        `SELECT ${exerciseEndedSql('$1::date', '$2::timestamptz')} AS ended`,
        [endsOn, now],
      )
      expect(result.rows[0].ended).toBe(ended)
    })

    it.each([
      // 03:30Z le 01/09 = 23:30 le 31/08 à Toronto (05:30 le 01/09 à Paris) : dans l'exercice.
      ['2026-09-01T03:30:00Z', true],
      ['2026-09-01T04:00:00Z', false],
      ['2025-09-01T03:59:59Z', false],
      ['2025-09-01T04:00:00Z', true],
    ])('appartenance à l’exercice 2025-09-01 → 2026-08-31 : début %s → %s', async (start, inside) => {
      const result = await query<{ inside: boolean }>(
        `SELECT ${startsInExerciseSql('$1::timestamptz', `'2025-09-01'::date`, `'2026-08-31'::date`)} AS inside`,
        [start],
      )
      expect(result.rows[0].inside).toBe(inside)
    })

    it.each([
      ["passage à l'heure d'été", '2026-03-08T06:30:00Z', '2026-03-08T08:30:00Z', '08/03/2026 01:30', '08/03/2026', '01:30 → 04:30'],
      ["retour à l'heure d'hiver (heure double)", '2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z', '01/11/2026 01:30', '01/11/2026', '01:30 → 01:30'],
      ['soirée, veille à Toronto et lendemain à Paris', '2026-06-11T23:00:00Z', '2026-06-12T01:00:00Z', '11/06/2026 19:00', '11/06/2026', '19:00 → 21:00'],
      // AD-7 (story 28.5), Toronto en été (UTC−4) : le jour de fin est celui de end − 1 µs.
      ['20h → 00h, un seul jour', '2026-06-12T00:00:00Z', '2026-06-12T04:00:00Z', '11/06/2026 20:00', '11/06/2026', '20:00 → 00:00'],
      ['20h → 00:01, deux jours', '2026-06-12T00:00:00Z', '2026-06-12T04:01:00Z', '11/06/2026 20:00', 'du 11/06/2026 au 12/06/2026', '20:00 → 00:01'],
      ['00h → 00h le lendemain, un seul jour', '2026-06-11T04:00:00Z', '2026-06-12T04:00:00Z', '11/06/2026 00:00', '11/06/2026', '00:00 → 00:00'],
    ])('formats SQL des exports et e-mails, %s', async (_label, start, end, dateTime, slotDate, slotTime) => {
      const result = await query<{ date_time: string; slot_date: string; slot_time: string }>(
        `SELECT ${orgDateTimeTextSql('$1::timestamptz')} AS date_time,
                ${orgSlotEmailDateSql('$1::timestamptz', '$2::timestamptz')} AS slot_date,
                ${orgSlotEmailTimeSql('$1::timestamptz', '$2::timestamptz')} AS slot_time`,
        [start, end],
      )
      expect(result.rows[0]).toEqual({ date_time: dateTime, slot_date: slotDate, slot_time: slotTime })
    })
  })

  describe('modification et suppression', () => {
    it('modifie nom et dates', async () => {
      const created = await createExercise({ name: 'Ancien', startsOn: '2025-01-01', endsOn: '2025-12-31' })

      const res = await request(testServer())
        .put(`/api/admin/exercises/${created.body.data.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Nouveau', startsOn: '2025-02-01', endsOn: '2025-11-30' })

      expect(res.status).toBe(200)
      expect(res.body.data).toMatchObject({ name: 'Nouveau', startsOn: '2025-02-01', endsOn: '2025-11-30' })
    })

    it.each([
      ['inconnu', '00000000-0000-4000-8000-000000000000'],
      ['mal formé', 'pas-un-uuid'],
    ])('répond 404 EXERCISE_NOT_FOUND pour un identifiant %s', async (_label, id) => {
      const body = { name: 'X', startsOn: '2025-01-01', endsOn: '2025-12-31' }
      const auth = { Authorization: `Bearer ${adminToken}` }

      const put = await request(testServer()).put(`/api/admin/exercises/${id}`).set(auth).send(body)
      const del = await request(testServer()).delete(`/api/admin/exercises/${id}`).set(auth)
      const ref = await request(testServer()).put(`/api/admin/exercises/${id}/reference`).set(auth)

      for (const res of [put, del, ref]) {
        expect(res.status).toBe(404)
        expect(res.body.error).toEqual({ code: 'EXERCISE_NOT_FOUND', message: exerciseNotFound().message })
      }
    })
  })

  describe('exercice de référence', () => {
    it("bascule la référence en une instruction, quel que soit l'ordre physique des lignes", async () => {
      // A est inséré avant B : désigner A alors que B est la référence met à
      // jour A (→ true) avant B (→ false). Un index unique non différable
      // rejetterait ce doublon transitoire.
      const a = (await createExercise({ name: 'A', startsOn: '2024-09-01', endsOn: '2025-08-31' })).body.data.id
      const b = (await createExercise({ name: 'B', startsOn: '2025-09-01', endsOn: '2026-08-31' })).body.data.id
      const auth = { Authorization: `Bearer ${adminToken}` }

      const first = await request(testServer()).put(`/api/admin/exercises/${b}/reference`).set(auth)
      expect(first.status).toBe(200)
      expect(first.body.data).toMatchObject({ id: b, isReference: true })
      expect(await references()).toEqual([b])

      const second = await request(testServer()).put(`/api/admin/exercises/${a}/reference`).set(auth)
      expect(second.status).toBe(200)
      expect(await references()).toEqual([a])
    })

    it('un identifiant inconnu laisse la référence courante intacte', async () => {
      const a = (await createExercise({ name: 'A', startsOn: '2024-09-01', endsOn: '2025-08-31' })).body.data.id
      const auth = { Authorization: `Bearer ${adminToken}` }
      await request(testServer()).put(`/api/admin/exercises/${a}/reference`).set(auth)

      await request(testServer()).put('/api/admin/exercises/00000000-0000-4000-8000-000000000000/reference').set(auth)

      expect(await references()).toEqual([a])
    })

    it("supprimer la référence ne laisse aucune référence, sans désignation automatique", async () => {
      const a = (await createExercise({ name: 'A', startsOn: '2024-09-01', endsOn: '2025-08-31' })).body.data.id
      await createExercise({ name: 'B', startsOn: '2025-09-01', endsOn: '2026-08-31' })
      const auth = { Authorization: `Bearer ${adminToken}` }
      await request(testServer()).put(`/api/admin/exercises/${a}/reference`).set(auth)

      const res = await request(testServer()).delete(`/api/admin/exercises/${a}`).set(auth)

      expect(res.status).toBe(204)
      expect(await references()).toEqual([])
      expect(await query('SELECT 1 FROM exercises')).toHaveProperty('rowCount', 1)
    })

    it('la base refuse deux références simultanées', async () => {
      await createExercise({ name: 'A', startsOn: '2024-09-01', endsOn: '2025-08-31' })
      await createExercise({ name: 'B', startsOn: '2025-09-01', endsOn: '2026-08-31' })

      await expect(query('UPDATE exercises SET is_reference = true')).rejects.toThrow(/exercises_single_reference/)
    })
  })

  describe('accès', () => {
    it("refuse les routes d'administration à un membre", async () => {
      const res = await request(testServer()).get('/api/admin/exercises').set('Authorization', `Bearer ${memberToken}`)
      expect(res.status).toBe(403)
    })

    it('expose la même liste au membre via GET /api/me/exercises', async () => {
      await createExercise({ name: 'Annuel', startsOn: '2025-09-01', endsOn: '2026-08-31' })

      const admin = await request(testServer()).get('/api/admin/exercises').set('Authorization', `Bearer ${adminToken}`)
      const member = await request(testServer()).get('/api/me/exercises').set('Authorization', `Bearer ${memberToken}`)

      expect(member.status).toBe(200)
      expect(member.body.data).toEqual(admin.body.data)
    })
  })
})
