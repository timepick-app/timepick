import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import { testServer } from '../helpers/test-server'
import pool from '../../db/pool'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import fs from 'fs'
import path from 'path'
import { HOUR_TYPE_COLORS } from '@timepick/shared'

const MIGRATION_051 = fs.readFileSync(path.resolve(__dirname, '../../migrations/051_hour_type_code_color.sql'), 'utf8')

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

/**
 * Types d'heures (story 29.1, AD-1 / AD-2) : migration, CRUD admin, défaut
 * unique, suppression avec remplacement sous verrou de table.
 *
 * Users persistants (beforeAll) ; chaque test tourne dans une transaction
 * rollbackée, sauf le test concurrent, qui a besoin de deux connexions et
 * remet lui-même l'état d'origine (un seul type « Heures », par défaut).
 */
describe('Hour types API', () => {
  let adminToken: string
  let memberToken: string

  async function createTestUser(role: 'admin' | 'user'): Promise<string> {
    const suffix = `${Date.now()}-${Math.random().toString(36).substring(7)}`
    const result = await query<{ id: string }>(
      `INSERT INTO users (email, first_name, role) VALUES ($1, $2, $3) RETURNING id`,
      [`test-hour-types-${role}-${suffix}@example.com`, 'Test', role],
    )
    return result.rows[0].id
  }

  const sign = (userId: string, role: string) => jwt.sign({ ...sessionClaims(), userId, role }, JWT_SECRET, { expiresIn: '1h' })
  const admin = () => ({ Authorization: `Bearer ${adminToken}` })

  // Codes distincts d'un appel à l'autre (« A0 », « A1 »…), jamais le « H » du type « Heures ».
  let codeCounter = 0
  const nextCode = () => {
    const n = codeCounter++ % 260
    return `${String.fromCharCode(65 + Math.floor(n / 10))}${n % 10}`
  }

  async function createType(name: string, fields: { code?: string; color?: string } = {}) {
    return request(testServer())
      .post('/api/admin/hour-types')
      .set(admin())
      .send({ name, code: fields.code ?? nextCode(), color: fields.color ?? 'amber' })
  }

  const putType = (id: string, body: { name: string; code?: string; color?: string }) =>
    request(testServer())
      .put(`/api/admin/hour-types/${id}`)
      .set(admin())
      .send({ code: nextCode(), color: 'blue', ...body })

  async function defaultType(): Promise<{ id: string; name: string }> {
    const result = await query<{ id: string; name: string }>(`SELECT id, name FROM hour_types WHERE is_default`)
    expect(result.rows).toHaveLength(1)
    return result.rows[0]
  }

  async function insertEvent(hourTypeId?: string): Promise<string> {
    const result = hourTypeId
      ? await query<{ id: string }>(`INSERT INTO events (name, hour_type_id) VALUES ('Évt types', $1) RETURNING id`, [hourTypeId])
      : await query<{ id: string }>(`INSERT INTO events (name) VALUES ('Évt types') RETURNING id`)
    return result.rows[0].id
  }

  async function insertSlot(eventId: string, hourTypeId: string | null): Promise<string> {
    const result = await query<{ id: string }>(
      `INSERT INTO slots (event_id, start_time, end_time, capacity, hour_type_id)
       VALUES ($1, NOW() - INTERVAL '3 hours', NOW() - INTERVAL '2 hours', 2, $2) RETURNING id`,
      [eventId, hourTypeId],
    )
    return result.rows[0].id
  }

  /** Heure déclarée d'hier du membre de test, insérée directement (aucun service d'écriture en 29.3a). */
  async function insertEntry(hourTypeId: string): Promise<string> {
    const result = await query<{ id: string }>(
      `INSERT INTO hour_entries (user_id, hour_type_id, start_time, end_time, status)
       SELECT id, $1, NOW() - INTERVAL '1 day', NOW() - INTERVAL '23 hours', 'validated'
       FROM users WHERE email LIKE 'test-hour-types-user-%' LIMIT 1 RETURNING id`,
      [hourTypeId],
    )
    return result.rows[0].id
  }

  beforeAll(async () => {
    adminToken = sign(await createTestUser('admin'), 'admin')
    memberToken = sign(await createTestUser('user'), 'user')
  })

  afterAll(async () => {
    await query(`DELETE FROM users WHERE email LIKE 'test-hour-types-%'`)
  })

  describe('dans une transaction', () => {
    beforeEach(startTestTransaction)
    afterEach(rollbackTestTransaction)

    it('migration : un seul type « Heures », par défaut ; colonnes et vue typées', async () => {
      const types = await query(`SELECT name, is_default FROM hour_types`)
      expect(types.rows).toEqual([{ name: 'Heures', is_default: true }])

      const columns = await query<{ table_name: string; is_nullable: string; column_default: string | null }>(
        `SELECT table_name, is_nullable, column_default FROM information_schema.columns
          WHERE column_name = 'hour_type_id' AND table_name IN ('events', 'slots') ORDER BY table_name`,
      )
      expect(columns.rows).toEqual([
        { table_name: 'events', is_nullable: 'NO', column_default: 'default_hour_type_id()' },
        { table_name: 'slots', is_nullable: 'YES', column_default: null },
      ])

      const viewColumns = await query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'accountable_bookings' ORDER BY ordinal_position`,
      )
      expect(viewColumns.rows.at(-1)).toEqual({ column_name: 'hour_type_id' })
    })

    it("vue accountable_bookings : type effectif = type du créneau, sinon celui de l'événement", async () => {
      const other = (await createType('Associatives')).body.data.id as string
      const { id: defaultId } = await defaultType()
      const eventId = await insertEvent()
      await query(`UPDATE events SET is_published = true WHERE id = $1`, [eventId])
      const inherited = await insertSlot(eventId, null)
      const own = await insertSlot(eventId, other)
      const userId = (await query<{ id: string }>(`SELECT id FROM users WHERE email LIKE 'test-hour-types-user-%'`)).rows[0].id
      await query(`INSERT INTO bookings (slot_id, user_id) VALUES ($1, $3), ($2, $3)`, [inherited, own, userId])

      const rows = await query<{ slot_id: string; hour_type_id: string }>(
        `SELECT slot_id, hour_type_id FROM accountable_bookings WHERE event_id = $1`,
        [eventId],
      )
      expect(Object.fromEntries(rows.rows.map((r) => [r.slot_id, r.hour_type_id]))).toEqual({
        [inherited]: defaultId,
        [own]: other,
      })
    })

    it('création d\'événement par l\'API sans hourTypeId ⇒ type par défaut', async () => {
      const res = await request(testServer()).post('/api/admin/events').set(admin()).send({ name: 'Sans type' })
      expect(res.status).toBe(201)
      const row = await query(`SELECT hour_type_id FROM events WHERE id = $1`, [res.body.data.id])
      expect(row.rows[0].hour_type_id).toBe((await defaultType()).id)
    })

    it('le défaut suit la désignation pour les insertions suivantes', async () => {
      const other = (await createType('Lucratives')).body.data.id as string
      await request(testServer()).put(`/api/admin/hour-types/${other}/default`).set(admin()).expect(200)
      const eventId = await insertEvent()
      const row = await query(`SELECT hour_type_id FROM events WHERE id = $1`, [eventId])
      expect(row.rows[0].hour_type_id).toBe(other)
    })

    it('liste dans l\'ordre de création, avec les volumes, heures déclarées comprises', async () => {
      const other = (await createType('  Associatives ', { code: ' As ', color: 'teal' })).body
      expect(other.data).toEqual({ id: expect.any(String), name: 'Associatives', code: 'As', color: 'teal', isDefault: false })
      const eventId = await insertEvent(other.data.id)
      await insertSlot(eventId, other.data.id)
      await insertEntry(other.data.id)
      await insertEntry(other.data.id)

      const res = await request(testServer()).get('/api/admin/hour-types').set(admin())
      expect(res.status).toBe(200)
      expect(res.body.data.map((t: { name: string }) => t.name)).toEqual(['Heures', 'Associatives'])
      expect(res.body.data[1].usage).toEqual({ events: 1, slots: 1, entries: 2 })

      const usage = await request(testServer()).get(`/api/admin/hour-types/${other.data.id}/usage`).set(admin())
      expect(usage.body.data).toEqual({ events: 1, slots: 1, entries: 2 })
    })

    it.each([
      ['vide', '   '],
      ['plus de 60 caractères', 'x'.repeat(61)],
    ])('refuse un nom %s (400)', async (_label, name) => {
      const res = await createType(name)
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
    })

    // Un test par refus : la violation d'index annule la transaction de test.
    it('refuse à la création un nom déjà pris, casse et espaces de bord ignorés', async () => {
      const created = await createType('  heures ')
      expect(created.status).toBe(409)
      expect(created.body.error.code).toBe('HOUR_TYPE_NAME_TAKEN')
    })

    it('refuse au renommage un nom déjà pris', async () => {
      const other = (await createType('Associatives')).body.data.id
      const renamed = await putType(other, { name: 'HEURES' })
      expect(renamed.status).toBe(409)
      expect(renamed.body.error.code).toBe('HOUR_TYPE_NAME_TAKEN')
    })

    it('renomme un type', async () => {
      const { id } = await defaultType()
      const res = await putType(id, { name: 'Bénévolat', code: 'B', color: 'violet' })
      expect(res.body.data).toEqual({ id, name: 'Bénévolat', code: 'B', color: 'violet', isDefault: true })
    })

    it('migration 051 : « Heures » reçoit le code H et la première couleur de la série', async () => {
      const rows = await query(`SELECT name, code, color FROM hour_types`)
      expect(rows.rows).toEqual([{ name: 'Heures', code: 'H', color: HOUR_TYPE_COLORS[0] }])
    })

    it('migration 051 : le CHECK de color recopie exactement HOUR_TYPE_COLORS', async () => {
      const def = await query<{ def: string }>(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'hour_types_color_valid'`,
      )
      const keys = [...def.rows[0].def.matchAll(/'([a-z]+)'::text/g)].map((m) => m[1])
      expect(keys).toEqual([...HOUR_TYPE_COLORS])
    })

    it('migration 051 rejouée : initiale désambiguïsée, secours, couleurs dans l’ordre de la série', async () => {
      await query(`ALTER TABLE hour_types DROP COLUMN code, DROP COLUMN color`)
      const names = ['Hebdo', 'Habitat', 'Échanges', '2025 !', '!!', 'Hé', 'ha']
      for (const [index, name] of names.entries()) {
        await query(`INSERT INTO hour_types (name, position, created_at) VALUES ($1, $2::int, NOW() + $2::int * INTERVAL '1 second')`, [
          name,
          index + 1,
        ])
      }
      await query(MIGRATION_051)

      const rows = await query<{ name: string; code: string; color: string }>(
        `SELECT name, code, color FROM hour_types ORDER BY position, created_at`,
      )
      expect(rows.rows.map((r) => [r.name, r.code])).toEqual([
        ['Heures', 'H'],
        ['Hebdo', 'E'], // H pris ⇒ lettre suivante
        ['Habitat', 'A'],
        ['Échanges', 'É'],
        ['2025 !', '2'],
        ['!!', 'B'], // ni lettre ni chiffre ⇒ secours A–Z, A pris
        ['Hé', 'HÉ'], // H et É pris ⇒ initiale + lettre suivante
        ['ha', 'HA'], // H et A pris ⇒ initiale + lettre suivante, en majuscules
      ])
      expect(rows.rows.map((r) => r.color)).toEqual([...HOUR_TYPE_COLORS])
    })

    it('migration 051 : code unique sans casse ni espaces de bord, CHECK de longueur et de couleur', async () => {
      await expect(
        query(`INSERT INTO hour_types (name, code, color, position) VALUES ('X', ' h ', 'blue', 9)`),
      ).rejects.toMatchObject({ code: '23505', constraint: 'idx_hour_types_code_unique' })
    })

    it.each([
      ['code vide', '  ', 'blue'],
      ['code de 3 caractères', 'ABC', 'blue'],
      ['couleur inconnue', 'X', 'pink'],
      ['couleur en majuscules', 'X', '#A1B2C3'],
    ])('migration 051 : la base refuse %s', async (_label, code, color) => {
      await expect(
        query(`INSERT INTO hour_types (name, code, color, position) VALUES ('X', $1, $2, 9)`, [code, color]),
      ).rejects.toMatchObject({ code: '23514' })
    })

    it('code élagué, couleur personnalisée mise en minuscules avant écriture', async () => {
      const res = await createType('Formation', { code: '  F2 ', color: '#A1B2C3' })
      expect(res.status).toBe(201)
      expect(res.body.data).toMatchObject({ code: 'F2', color: '#a1b2c3' })
      const row = await query(`SELECT code, color FROM hour_types WHERE id = $1`, [res.body.data.id])
      expect(row.rows[0]).toEqual({ code: 'F2', color: '#a1b2c3' })
    })

    it.each([
      ['code vide', { code: '   ' }],
      ['code de 3 caractères', { code: 'ABC' }],
      ['code avec espace', { code: 'A B' }],
      ['code avec ponctuation', { code: 'A!' }],
      ['code avec caractère de sens d’écriture', { code: 'A\u202e' }],
      ['couleur inconnue', { color: 'pink' }],
      ['couleur hexadécimale courte', { color: '#abc' }],
      ['couleur clé en majuscules', { color: 'BLUE' }],
    ])('refuse %s (400, jamais 500)', async (_label, fields) => {
      const res = await createType('Formation', fields)
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
    })

    it('refuse à la création un code déjà pris, casse et espaces de bord ignorés', async () => {
      const res = await createType('Formation', { code: ' h ' })
      expect(res.status).toBe(409)
      expect(res.body.error.code).toBe('HOUR_TYPE_CODE_TAKEN')
    })

    it('refuse à la modification un code déjà pris', async () => {
      const other = (await createType('Associatives', { code: 'A' })).body.data.id
      const res = await putType(other, { name: 'Associatives', code: 'H' })
      expect(res.status).toBe(409)
      expect(res.body.error.code).toBe('HOUR_TYPE_CODE_TAKEN')
    })

    it('désigne le défaut : un seul type le porte', async () => {
      const other = (await createType('Associatives')).body.data.id
      const res = await request(testServer()).put(`/api/admin/hour-types/${other}/default`).set(admin())
      expect(res.body.data).toMatchObject({ id: other, isDefault: true })
      expect((await defaultType()).id).toBe(other)
    })

    it.each([
      ['PUT /:id', (id: string) => request(testServer()).put(`/api/admin/hour-types/${id}`).send({ name: 'X', code: 'X', color: 'blue' })],
      ['PUT /:id/default', (id: string) => request(testServer()).put(`/api/admin/hour-types/${id}/default`)],
      ['GET /:id/usage', (id: string) => request(testServer()).get(`/api/admin/hour-types/${id}/usage`)],
      ['DELETE /:id', (id: string) => request(testServer()).delete(`/api/admin/hour-types/${id}`)],
    ])('%s : identifiant inconnu ou mal formé ⇒ 404 HOUR_TYPE_NOT_FOUND, défaut intact', async (_route, call) => {
      const before = await defaultType()
      for (const id of ['00000000-0000-4000-8000-000000000000', 'pas-un-uuid']) {
        const res = await call(id).set(admin())
        expect(res.status).toBe(404)
        expect(res.body.error.code).toBe('HOUR_TYPE_NOT_FOUND')
      }
      expect(await defaultType()).toEqual(before)
    })

    it('réservé aux administrateurs', async () => {
      const res = await request(testServer()).get('/api/admin/hour-types').set('Authorization', `Bearer ${memberToken}`)
      expect(res.status).toBe(403)
    })

    describe('suppression', () => {
      const remove = (id: string, replacementId?: string) =>
        request(testServer())
          .delete(`/api/admin/hour-types/${id}`)
          .query(replacementId ? { replacementId } : {})
          .set(admin())

      it('supprime un type inutilisé autre que le défaut sans remplaçant', async () => {
        const other = (await createType('Associatives')).body.data.id
        expect((await remove(other)).status).toBe(204)
        expect((await query(`SELECT 1 FROM hour_types WHERE id = $1`, [other])).rowCount).toBe(0)
      })

      it('dernier type ⇒ 409 HOUR_TYPE_LAST, sans remplaçant comme avec un remplaçant inconnu', async () => {
        const { id } = await defaultType()
        for (const replacementId of [undefined, '00000000-0000-4000-8000-000000000000']) {
          const res = await remove(id, replacementId)
          expect(res.status).toBe(409)
          expect(res.body.error.code).toBe('HOUR_TYPE_LAST')
        }
      })

      it('type utilisé sans remplaçant ⇒ 409 HOUR_TYPE_IN_USE', async () => {
        const other = (await createType('Associatives')).body.data.id
        await insertSlot(await insertEvent(), other)
        const res = await remove(other)
        expect(res.status).toBe(409)
        expect(res.body.error.code).toBe('HOUR_TYPE_IN_USE')
      })

      it('type porté par des heures déclarées seulement, sans remplaçant ⇒ 409 HOUR_TYPE_IN_USE', async () => {
        const other = (await createType('Associatives')).body.data.id
        await insertEntry(other)
        const res = await remove(other)
        expect(res.status).toBe(409)
        expect(res.body.error.code).toBe('HOUR_TYPE_IN_USE')
      })

      it('défaut inutilisé sans remplaçant ⇒ 409 HOUR_TYPE_DEFAULT_NEEDS_REPLACEMENT', async () => {
        await createType('Associatives')
        const other = (await createType('Lucratives')).body.data.id
        await request(testServer()).put(`/api/admin/hour-types/${other}/default`).set(admin()).expect(200)
        const res = await remove(other)
        expect(res.status).toBe(409)
        expect(res.body.error.code).toBe('HOUR_TYPE_DEFAULT_NEEDS_REPLACEMENT')
      })

      it('remplacement : événements et créneaux réaffectés, défaut transféré, en une fois', async () => {
        const { id: defaultId } = await defaultType()
        const replacement = (await createType('Associatives')).body.data.id
        const eventId = await insertEvent()
        const slotId = await insertSlot(eventId, defaultId)

        expect((await remove(defaultId, replacement)).status).toBe(204)
        expect((await query(`SELECT hour_type_id FROM events WHERE id = $1`, [eventId])).rows[0].hour_type_id).toBe(replacement)
        expect((await query(`SELECT hour_type_id FROM slots WHERE id = $1`, [slotId])).rows[0].hour_type_id).toBe(replacement)
        expect((await defaultType()).id).toBe(replacement)
        expect((await query(`SELECT 1 FROM events WHERE hour_type_id = $1`, [defaultId])).rowCount).toBe(0)
      })

      it('remplacement : heures déclarées réaffectées au remplaçant dans la même transaction', async () => {
        const { id: defaultId } = await defaultType()
        const removed = (await createType('Associatives')).body.data.id
        const entryId = await insertEntry(removed)
        const kept = await insertEntry(defaultId)

        expect((await remove(removed, defaultId)).status).toBe(204)
        const rows = await query<{ id: string; hour_type_id: string }>(
          `SELECT id, hour_type_id FROM hour_entries WHERE id = ANY($1::uuid[])`,
          [[entryId, kept]],
        )
        expect(Object.fromEntries(rows.rows.map((r) => [r.id, r.hour_type_id]))).toEqual({
          [entryId]: defaultId,
          [kept]: defaultId,
        })
        expect((await query(`SELECT 1 FROM hour_types WHERE id = $1`, [removed])).rowCount).toBe(0)
      })

      it('remplaçant inconnu ⇒ 404, remplaçant identique ou mal formé ⇒ 400 ; rien n\'est supprimé', async () => {
        const other = (await createType('Associatives')).body.data.id
        await insertEvent(other)
        expect((await remove(other, '00000000-0000-4000-8000-000000000000')).status).toBe(404)
        expect((await remove(other, other)).status).toBe(400)
        expect((await remove(other, 'pas-un-uuid')).status).toBe(400)
        expect((await query(`SELECT 1 FROM hour_types WHERE id = $1`, [other])).rowCount).toBe(1)
      })
    })
  })

  it('deux suppressions concurrentes des deux derniers types laissent un type', async () => {
    const { id: defaultId } = await defaultType()
    const other = (await createType('Concurrent')).body.data.id as string
    // Verrou tenu le temps que les deux suppressions soient en attente : elles
    // passent alors leurs contrôles l'une après l'autre, jamais ensemble.
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query('LOCK TABLE hour_types IN SHARE ROW EXCLUSIVE MODE')
      const pending = Promise.all([
        request(testServer()).delete(`/api/admin/hour-types/${defaultId}`).query({ replacementId: other }).set(admin()),
        request(testServer()).delete(`/api/admin/hour-types/${other}`).set(admin()),
      ])
      // Signal attendu : les deux suppressions bloquées sur le verrou de table.
      const waiting = async () =>
        (await holder.query<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM pg_locks WHERE relation = 'hour_types'::regclass AND NOT granted`,
        )).rows[0].n
      // Borne : si une suppression n'atteint jamais le verrou, échouer net plutôt que bloquer.
      const deadline = Date.now() + 5000
      while ((await waiting()) < 2) {
        if (Date.now() > deadline) throw new Error('Les deux suppressions ne se sont pas bloquées sur le verrou de table')
      }
      await holder.query('COMMIT')
      const responses = await pending

      expect(responses.map((r) => r.status).sort()).toEqual([204, 409])
      expect(responses.find((r) => r.status === 409)?.body.error.code).toBe('HOUR_TYPE_LAST')
      const left = await query<{ is_default: boolean }>(`SELECT is_default FROM hour_types`)
      expect(left.rows).toEqual([{ is_default: true }])
    } finally {
      // Sans effet après COMMIT ; libère le verrou si la borne a levé avant.
      await holder.query('ROLLBACK')
      holder.release()
      // État d'origine pour les autres suites : un seul type « Heures », par défaut.
      await query(`DELETE FROM hour_types WHERE NOT is_default AND id = $1`, [other])
      await query(`UPDATE hour_types SET name = 'Heures' WHERE is_default`)
    }
  })
})
