import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import type { AdminHoursEntryItem, AdminMemberHours, HourType, MyHours, MyHoursEntryItem, MyHoursItem } from '@timepick/shared'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import { createHourEntry, updateHourEntry } from '../../services/hour-entries.service'
import { getMyHoursEntry } from '../../services/me.service'
import * as hoursPolicy from '../../services/hoursPolicy'
import { hourEntryInputSchema } from '../../validators/hour-entries.validator'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'
const HOUR = 3_600_000

/** Instant ISO à `hoursAgo` heures dans le passé (négatif : futur). */
const ago = (hoursAgo: number): string => new Date(Date.now() - hoursAgo * HOUR).toISOString()

const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

async function createUser(role: 'user' | 'admin' = 'user'): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO users (email, first_name, role) VALUES ($1, 'Test', $2) RETURNING id`,
    [`hour-entries-${role}-${suffix()}@example.com`, role],
  )
  return result.rows[0].id
}

async function createEvent(userId: string | null, published = true): Promise<string> {
  const event = await query<{ id: string }>(`INSERT INTO events (name, is_published) VALUES ($1, $2) RETURNING id`, [
    `Kermesse ${suffix()}`,
    published,
  ])
  if (userId) await query('INSERT INTO event_users (event_id, user_id) VALUES ($1, $2)', [event.rows[0].id, userId])
  return event.rows[0].id
}

const defaultTypeId = async () => (await query<{ id: string }>('SELECT default_hour_type_id() AS id')).rows[0].id

const tokenFor = (userId: string, role = 'user') => jwt.sign({ ...sessionClaims(), userId, role }, JWT_SECRET, { expiresIn: '1h' })

/**
 * `POST /api/me/hour-entries`, `GET /api/me/hour-entries/last`,
 * `GET /api/me/hour-types` (story 29.6, AD-6 / AD-7 / AD-8). Transaction
 * rollbackée par test, sauf les tests concurrents, qui ont besoin de plusieurs
 * connexions et nettoient eux-mêmes leurs données.
 */
describe('Heures déclarées — écriture membre', () => {
  describe('dans une transaction de test', () => {
    let member: string
    let typeId: string

    const post = (body: object, userId = member) =>
      request(testServer())
        .post('/api/me/hour-entries')
        .set('Authorization', `Bearer ${tokenFor(userId)}`)
        .send(body)

    const entry = (start: number, end: number, extra: object = {}) => ({
      hourTypeId: typeId,
      eventId: null,
      startTime: ago(start),
      endTime: ago(end),
      ...extra,
    })

    beforeEach(async () => {
      await startTestTransaction()
      member = await createUser()
      typeId = await defaultTypeId()
    })

    afterEach(rollbackTestTransaction)

    it('exige une session', async () => {
      const res = await request(testServer()).post('/api/me/hour-entries').send({})
      expect(res.status).toBe(401)
    })

    it('enregistre l’heure avec son auteur ; la réponse est la ligne de GET /api/me/hours, sans auteur', async () => {
      const event = await createEvent(member)
      const res = await post(entry(5, 3, { eventId: event, comment: '  Rangement  ' }))

      expect(res.status).toBe(201)
      const created = res.body.data as MyHoursItem
      const hours = await request(testServer()).get('/api/me/hours').set('Authorization', `Bearer ${tokenFor(member)}`)
      const listed = (hours.body.data as MyHours).items.find((item) => item.id === created.id)
      expect(created).toEqual(listed)
      expect(created).toMatchObject({ source: 'entry', eventId: event, comment: 'Rangement', durationMinutes: 120, changedByAdmin: null })
      expect(JSON.stringify(res.body)).not.toMatch(/createdBy|updatedBy|created_by|updated_by/)

      const row = await query('SELECT created_by, updated_by FROM hour_entries WHERE id = $1', [created.id])
      expect(row.rows[0]).toEqual({ created_by: member, updated_by: member })
    })

    it('refuse un userId dans le corps (le propriétaire ne vient jamais du corps)', async () => {
      const other = await createUser()
      const res = await post({ ...entry(5, 3), userId: other })
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
    })

    it('instant sans décalage, fin avant le début, plus de 24 h : 400', async () => {
      const naive = await post(entry(5, 3, { startTime: '2026-01-10T10:00' }))
      const reversed = await post(entry(3, 5))
      const tooLong = await post(entry(30, 3))
      expect([naive.status, reversed.status, tooLong.status]).toEqual([400, 400, 400])
      expect(tooLong.body.error.message).toBe('Une déclaration dure au plus 24h.')
    })

    it('commentaire : 500 caractères au plus, caractère de contrôle refusé, saut de ligne Windows ramené à \\n', async () => {
      const long = await post(entry(30, 29, { comment: 'x'.repeat(501) }))
      const tab = await post(entry(28, 27, { comment: 'a\tb' }))
      const crlf = await post(entry(26, 25, { comment: 'ligne 1\r\nligne 2' }))
      expect([long.status, tab.status, crlf.status]).toEqual([400, 400, 201])
      expect(crlf.body.data.comment).toBe('ligne 1\nligne 2')
    })

    it('fin pas encore passée : 422 HOUR_ENTRY_NOT_ENDED', async () => {
      const res = await post(entry(1, -1))
      expect(res.status).toBe(422)
      expect(res.body.error.code).toBe('HOUR_ENTRY_NOT_ENDED')
    })

    it('début à plus de 10 ans : 422 HOUR_ENTRY_TOO_OLD', async () => {
      const elevenYears = 11 * 366 * 24
      const res = await post(entry(elevenYears, elevenYears - 2))
      expect(res.status).toBe(422)
      expect(res.body.error.code).toBe('HOUR_ENTRY_TOO_OLD')
    })

    it.each([
      ['non publié', async (user: string) => createEvent(user, false)],
      ['où le membre n’est pas invité', async () => createEvent(null)],
      ['inconnu', async () => '00000000-0000-4000-8000-000000000000'],
    ])('événement %s : 422 EVENT_NOT_ATTACHABLE', async (_label, makeEvent) => {
      const res = await post(entry(5, 3, { eventId: await makeEvent(member) }))
      expect(res.status).toBe(422)
      expect(res.body.error.code).toBe('EVENT_NOT_ATTACHABLE')
    })

    it('chevauchement avec une heure déclarée : 409 avec l’heure en conflit', async () => {
      const event = await createEvent(member)
      const first = await post(entry(6, 4, { eventId: event }))
      const res = await post(entry(5, 3))

      expect(res.status).toBe(409)
      expect(res.body.error.code).toBe('HOUR_ENTRY_OVERLAP')
      expect(res.body.error.details).toEqual({
        startTime: first.body.data.startTime,
        endTime: first.body.data.endTime,
        eventName: expect.stringContaining('Kermesse'),
        source: 'entry',
        status: 'pending',
      })
    })

    it('des heures bout à bout ne se chevauchent pas', async () => {
      const first = await post(entry(6, 4))
      const res = await post({ ...entry(4, 2), startTime: first.body.data.endTime })
      expect(res.status).toBe(201)
    })

    it('chevauchement avec un créneau réalisé : 409 ; une absence ou un créneau annulé ne comptent pas', async () => {
      const event = await createEvent(member)
      const slot = async (start: number, end: number, cancelled = false) =>
        (
          await query<{ id: string }>(
            `INSERT INTO slots (event_id, start_time, end_time, capacity, cancelled_at) VALUES ($1, $2, $3, 5, $4) RETURNING id`,
            [event, ago(start), ago(end), cancelled ? ago(48) : null],
          )
        ).rows[0].id
      const absent = await slot(30, 28)
      const cancelled = await slot(26, 24, true)
      const realized = await slot(10, 8)
      await query('INSERT INTO bookings (slot_id, user_id, is_absent) VALUES ($1, $2, true)', [absent, member])
      await query('INSERT INTO bookings (slot_id, user_id) VALUES ($1, $2), ($3, $2)', [cancelled, member, realized])

      expect((await post(entry(29.5, 28.5))).status).toBe(201)
      expect((await post(entry(25.5, 24.5))).status).toBe(201)
      const res = await post(entry(9, 7))
      expect(res.status).toBe(409)
      expect(res.body.error.details).toMatchObject({ source: 'booking', startTime: expect.any(String) })

      // Événement dépublié : son créneau ne compte plus, il ne bloque plus rien.
      await query('UPDATE events SET is_published = false WHERE id = $1', [event])
      expect((await post(entry(9, 7))).status).toBe(201)
    })

    it('type d’heures inconnu : 404 HOUR_TYPE_NOT_FOUND', async () => {
      const res = await post(entry(5, 3, { hourTypeId: '00000000-0000-4000-8000-000000000000' }))
      expect(res.status).toBe(404)
      expect(res.body.error.code).toBe('HOUR_TYPE_NOT_FOUND')
    })

    it('membre inconnu (supprimé entre-temps) : 404 USER_NOT_FOUND', async () => {
      const input = hourEntryInputSchema.parse(entry(5, 3))
      const ghost = '00000000-0000-4000-8000-000000000000'
      await expect(createHourEntry({ userId: ghost, role: 'user' }, ghost, input, getMyHoursEntry)).rejects.toMatchObject({
        statusCode: 404,
        code: 'USER_NOT_FOUND',
      })
    })

    it('un membre ne déclare pas pour un autre : 404 USER_NOT_FOUND (AD-7)', async () => {
      const other = await createUser()
      const input = hourEntryInputSchema.parse(entry(5, 3))
      await expect(createHourEntry({ userId: member, role: 'user' }, other, input, getMyHoursEntry)).rejects.toMatchObject({
        code: 'USER_NOT_FOUND',
      })
    })

    it('GET /last : type et durée de la dernière heure déclarée par le membre lui-même', async () => {
      const get = () =>
        request(testServer()).get('/api/me/hour-entries/last').set('Authorization', `Bearer ${tokenFor(member)}`)
      expect((await get()).body).toEqual({ data: null })

      await post(entry(30, 28))
      await post(entry(10, 9.5))
      // Une seule transaction de test : `created_at` serait identique partout.
      await query(`UPDATE hour_entries SET created_at = created_at - (end_time - start_time) * 100 WHERE user_id = $1`, [member])
      // Ressaisie par un administrateur, créée en dernier : ignorée.
      const admin = await createUser('admin')
      await createHourEntry({ userId: admin, role: 'admin' }, member, hourEntryInputSchema.parse(entry(5, 1)), getMyHoursEntry)

      expect((await get()).body).toEqual({ data: { hourTypeId: typeId, durationMinutes: 30 } })
    })

    it('GET /hour-types : tous les types, dans l’ordre', async () => {
      const res = await request(testServer()).get('/api/me/hour-types').set('Authorization', `Bearer ${tokenFor(member)}`)
      expect(res.status).toBe(200)
      const ids = (await query<{ id: string }>('SELECT id FROM hour_types ORDER BY position, created_at')).rows.map((r) => r.id)
      expect((res.body.data as HourType[]).map((t) => t.id)).toEqual(ids)
      expect(Object.keys(res.body.data[0]).sort()).toEqual(['code', 'color', 'id', 'isDefault', 'name'])
    })

    it('121ᵉ écriture d’une minute : 429 RATE_LIMITED', async () => {
      // 120 heures déclarées d'une minute chacune, sans chevauchement.
      for (let i = 0; i < 120; i++) {
        const res = await post(entry(200 - i / 30, 200 - i / 30 - 1 / 60))
        expect(res.status).toBe(201)
      }
      const res = await post(entry(2, 1))
      expect(res.status).toBe(429)
      expect(res.body.error.code).toBe('RATE_LIMITED')
    })

    describe('PUT / DELETE /api/me/hour-entries/:id (story 29.7)', () => {
      /** À la révision actuelle ; 1 pour un identifiant sans ligne. */
      const put = async (id: string, body: object, userId = member) => {
        const { rows } = await query<{ revision: number }>('SELECT revision FROM hour_entries WHERE id::text = $1', [id])
        return request(testServer())
          .put(`/api/me/hour-entries/${id}`)
          .set('Authorization', `Bearer ${tokenFor(userId)}`)
          .send({ ...body, revision: rows[0]?.revision ?? 1 })
      }
      const del = async (id: string, userId = member) => {
        const { rows } = await query<{ revision: number }>('SELECT revision FROM hour_entries WHERE id::text = $1', [id])
        return request(testServer())
          .delete(`/api/me/hour-entries/${id}?revision=${rows[0]?.revision ?? 1}`)
          .set('Authorization', `Bearer ${tokenFor(userId)}`)
      }
      const rowOf = async (id: string) => (await query('SELECT * FROM hour_entries WHERE id = $1', [id])).rows[0]

      it('la ligne d’un autre membre : 404 HOUR_ENTRY_NOT_FOUND en PUT et en DELETE, ligne inchangée', async () => {
        const other = await createUser()
        const theirs = (await post(entry(5, 3, { comment: 'à B' }), other)).body.data as MyHoursItem
        const before = await rowOf(theirs.id)

        const updated = await put(theirs.id, entry(8, 6, { comment: 'piraté' }))
        const deleted = await del(theirs.id)

        expect([updated.status, deleted.status]).toEqual([404, 404])
        expect([updated.body.error.code, deleted.body.error.code]).toEqual(['HOUR_ENTRY_NOT_FOUND', 'HOUR_ENTRY_NOT_FOUND'])
        expect(await rowOf(theirs.id)).toEqual(before)
      })

      it('identifiant mal formé ou inconnu : 404 HOUR_ENTRY_NOT_FOUND', async () => {
        const unknown = '00000000-0000-4000-8000-000000000000'
        const responses = [await put('pas-un-uuid', entry(5, 3)), await del('pas-un-uuid'), await put(unknown, entry(5, 3)), await del(unknown)]
        expect(responses.map((r) => [r.status, r.body.error.code])).toEqual(Array(4).fill([404, 'HOUR_ENTRY_NOT_FOUND']))
      })

      it('la ligne ne se compte pas dans son propre chevauchement ; une autre heure, si', async () => {
        const mine = (await post(entry(6, 4))).body.data as MyHoursItem
        await post(entry(12, 10))

        expect((await put(mine.id, entry(5, 3))).status).toBe(200)
        const res = await put(mine.id, entry(11, 9))
        expect(res.status).toBe(409)
        expect(res.body.error.code).toBe('HOUR_ENTRY_OVERLAP')
      })

      it.each([
        ['dépublié', (event: string) => query('UPDATE events SET is_published = false WHERE id = $1', [event])],
        ['dont le membre est désinvité', (event: string) => query('DELETE FROM event_users WHERE event_id = $1', [event])],
      ])('rattachement inchangé à un événement %s : conservé ; un autre rattachement non autorisé est refusé', async (_label, revoke) => {
        const event = await createEvent(member)
        const mine = (await post(entry(5, 3, { eventId: event }))).body.data as MyHoursItem
        await revoke(event)

        const kept = await put(mine.id, entry(5, 3, { eventId: event, comment: 'Corrigé' }))
        expect(kept.status).toBe(200)
        expect(kept.body.data).toMatchObject({ eventId: event, eventName: expect.stringContaining('Kermesse'), comment: 'Corrigé' })

        const refused = await put(mine.id, entry(5, 3, { eventId: await createEvent(member, false) }))
        expect(refused.status).toBe(422)
        expect(refused.body.error.code).toBe('EVENT_NOT_ATTACHABLE')
        expect((await rowOf(mine.id)).event_id).toBe(event)
      })

      it('réponse de PUT = ligne de GET /api/me/hours, sans auteur', async () => {
        const mine = (await post(entry(5, 3))).body.data as MyHoursItem
        const res = await put(mine.id, entry(4, 2, { comment: 'Rangement' }))

        expect(res.status).toBe(200)
        const hours = await request(testServer()).get('/api/me/hours').set('Authorization', `Bearer ${tokenFor(member)}`)
        expect(res.body.data).toEqual((hours.body.data as MyHours).items.find((item) => item.id === mine.id))
        expect(res.body.data).toMatchObject({ durationMinutes: 120, comment: 'Rangement' })
        expect(JSON.stringify(res.body)).not.toMatch(/createdBy|updatedBy|created_by|updated_by/)
      })

      it('updated_by et updated_at écrits : une heure ajoutée par un admin, corrigée par le membre, n’a plus de trace admin', async () => {
        const admin = await createUser('admin')
        const added = await createHourEntry({ userId: admin, role: 'admin' }, member, hourEntryInputSchema.parse(entry(5, 3)), getMyHoursEntry)
        // Une seule transaction de test : `NOW()` est constant, l'insertion est antidatée.
        await query(`UPDATE hour_entries SET created_at = created_at - INTERVAL '1 hour', updated_at = updated_at - INTERVAL '1 hour' WHERE id = $1`, [added.id])

        const res = await put(added.id, entry(5, 3, { comment: 'Vu' }))

        expect(res.body.data.changedByAdmin).toBeNull()
        const row = await query<{ created_by: string; updated_by: string; fresh: boolean }>(
          'SELECT created_by, updated_by, updated_at = NOW() AND updated_at > created_at AS fresh FROM hour_entries WHERE id = $1',
          [added.id],
        )
        expect(row.rows[0]).toEqual({ created_by: admin, updated_by: member, fresh: true })
      })

      it('updated_by = l’acteur de la modification (service)', async () => {
        const mine = (await post(entry(5, 3))).body.data as MyHoursEntryItem
        const admin = await createUser('admin')
        await updateHourEntry({ userId: admin, role: 'admin' }, member, mine.id, hourEntryInputSchema.parse(entry(5, 3, { comment: 'Corrigé' })), getMyHoursEntry, mine.revision)
        expect((await rowOf(mine.id)).updated_by).toBe(admin)
      })

      it('DELETE : 204, la ligne disparaît de /api/me/hours', async () => {
        const mine = (await post(entry(5, 3))).body.data as MyHoursItem
        const res = await del(mine.id)

        expect(res.status).toBe(204)
        expect(await rowOf(mine.id)).toBeUndefined()
        const hours = await request(testServer()).get('/api/me/hours').set('Authorization', `Bearer ${tokenFor(member)}`)
        expect((hours.body.data as MyHours).items.some((item) => item.id === mine.id)).toBe(false)
      })

      it('PUT et DELETE partagent le limiteur des écritures : 121ᵉ écriture d’une minute ⇒ 429', async () => {
        const mine = (await post(entry(5, 3))).body.data as MyHoursItem
        for (let i = 0; i < 119; i++) expect((await put(mine.id, entry(5, 3))).status).toBe(200)

        const [updated, deleted] = [await put(mine.id, entry(5, 3)), await del(mine.id)]
        expect([updated.status, deleted.status]).toEqual([429, 429])
        expect(deleted.body.error.code).toBe('RATE_LIMITED')
        expect(await rowOf(mine.id)).toBeDefined()
      })
    })
  })

  describe('écritures concurrentes (connexions distinctes)', () => {
    const created: string[] = []

    afterEach(async () => {
      // Heures supprimées en cascade avec leur propriétaire.
      await query('DELETE FROM users WHERE id = ANY($1::uuid[])', [created.splice(0)])
    })

    it('deux déclarations simultanées et chevauchantes du même membre : une seule passe', async () => {
      const member = await createUser()
      created.push(member)
      const typeId = await defaultTypeId()
      const body = { hourTypeId: typeId, eventId: null, startTime: ago(5), endTime: ago(3) }
      const post = () =>
        request(testServer()).post('/api/me/hour-entries').set('Authorization', `Bearer ${tokenFor(member)}`).send(body)

      const responses = await Promise.all([post(), post()])

      expect(responses.map((r) => r.status).sort()).toEqual([201, 409])
      const count = await query<{ n: number }>('SELECT COUNT(*)::int AS n FROM hour_entries WHERE user_id = $1', [member])
      expect(count.rows[0].n).toBe(1)
    })

    it('deux administrateurs déclarant l’un pour l’autre, en même temps : aucun interblocage', async () => {
      const [a, b] = [await createUser('admin'), await createUser('admin')]
      created.push(a, b)
      const input = hourEntryInputSchema.parse({ hourTypeId: await defaultTypeId(), eventId: null, startTime: ago(5), endTime: ago(3) })
      // A verrouille B, B verrouille A, puis chacun insère des clés vers les deux
      // lignes (`user_id`, `created_by`, `FOR KEY SHARE`) : avec un verrou
      // exclusif complet au lieu de `FOR NO KEY UPDATE`, 40P01.
      const [forB, forA] = await Promise.all([
        createHourEntry({ userId: a, role: 'admin' }, b, input, getMyHoursEntry),
        createHourEntry({ userId: b, role: 'admin' }, a, input, getMyHoursEntry),
      ])
      expect([forB.source, forA.source]).toEqual(['entry', 'entry'])
      const rows = await query<{ user_id: string; created_by: string }>(
        'SELECT user_id, created_by FROM hour_entries WHERE user_id = ANY($1::uuid[]) ORDER BY created_by',
        [[a, b]],
      )
      expect(rows.rows.map((r) => [r.created_by, r.user_id]).sort()).toEqual([[a, b], [b, a]].sort())
    })
  })
})

/**
 * Heures d'un membre côté administrateur (story 29.8, AD-6 étape 0, AD-7,
 * AD-8) : `POST /api/admin/users/:id/hour-entries`, `PUT` / `DELETE
 * /api/admin/hour-entries/:id`, `GET /api/admin/users/:id/{hours,events,hour-entries/last}`.
 */
describe('Heures déclarées — administrateur', () => {
  let member: string
  let admin: string
  let typeId: string
  const ADMIN_FIRST = 'Adélaïde'
  const ADMIN_LAST = 'Zorglub'

  const entry = (start: number, end: number, extra: object = {}) => ({
    hourTypeId: typeId,
    eventId: null,
    startTime: ago(start),
    endTime: ago(end),
    ...extra,
  })
  const as = (userId: string, role = 'user') => `Bearer ${tokenFor(userId, role)}`
  const adminPost = (body: object, target = member) =>
    request(testServer()).post(`/api/admin/users/${target}/hour-entries`).set('Authorization', as(admin, 'admin')).send(body)
  /** Envoie la révision courante, comme un formulaire ouvert à l'instant. */
  const adminPut = async (id: string, body: object) => {
    const row = await query<{ revision: number }>('SELECT revision FROM hour_entries WHERE id::text = $1', [id])
    return request(testServer())
      .put(`/api/admin/hour-entries/${id}`)
      .set('Authorization', as(admin, 'admin'))
      .send({ ...body, revision: row.rows[0]?.revision ?? 1 })
  }
  const adminDel = async (id: string) => {
    const row = await query<{ revision: number }>('SELECT revision FROM hour_entries WHERE id::text = $1', [id])
    return request(testServer())
      .delete(`/api/admin/hour-entries/${id}?revision=${row.rows[0]?.revision ?? 1}`)
      .set('Authorization', as(admin, 'admin'))
  }
  const adminGet = (path: string) => request(testServer()).get(`/api/admin${path}`).set('Authorization', as(admin, 'admin'))
  const meGet = (path: string) => request(testServer()).get(`/api/me${path}`).set('Authorization', as(member))
  const rowOf = async (id: string) => (await query('SELECT * FROM hour_entries WHERE id = $1', [id])).rows[0]
  /** `NOW()` est constant dans la transaction de test : l'écriture précédente est antidatée. */
  const backdate = (id: string) =>
    query(`UPDATE hour_entries SET created_at = created_at - INTERVAL '1 hour', updated_at = updated_at - INTERVAL '1 hour' WHERE id = $1`, [id])

  beforeEach(async () => {
    await startTestTransaction()
    member = await createUser()
    admin = (
      await query<{ id: string }>(
        `INSERT INTO users (email, first_name, last_name, role) VALUES ($1, $2, $3, 'admin') RETURNING id`,
        [`hour-entries-named-admin-${suffix()}@example.com`, ADMIN_FIRST, ADMIN_LAST],
      )
    ).rows[0].id
    typeId = await defaultTypeId()
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await rollbackTestTransaction()
  })

  it('POST : 201, heure du membre écrite par l’admin, réponse avec l’auteur nommé', async () => {
    const res = await adminPost(entry(5, 3, { comment: 'Fiche papier' }))

    expect(res.status).toBe(201)
    const item = res.body.data as AdminHoursEntryItem
    expect(item).toMatchObject({
      source: 'entry',
      durationMinutes: 120,
      comment: 'Fiche papier',
      lastChange: { kind: 'created', by: { firstName: ADMIN_FIRST, lastName: ADMIN_LAST } },
    })
    expect(await rowOf(item.id)).toMatchObject({ user_id: member, created_by: admin, updated_by: admin })
  })

  it('POST : membre inconnu ou identifiant mal formé ⇒ 404 USER_NOT_FOUND', async () => {
    const responses = [await adminPost(entry(5, 3), '00000000-0000-4000-8000-000000000000'), await adminPost(entry(5, 3), 'x')]
    expect(responses.map((r) => [r.status, r.body.error.code])).toEqual(Array(2).fill([404, 'USER_NOT_FOUND']))
  })

  it('aucune réponse /api/me/* ne contient l’identifiant ni le nom de l’admin auteur, POST et PUT compris', async () => {
    const added = (await adminPost(entry(5, 3))).body.data as AdminHoursEntryItem
    await backdate(added.id)
    const { rows } = await query<{ revision: number }>('SELECT revision FROM hour_entries WHERE id = $1', [added.id])
    const responses = [
      await meGet('/hours'),
      await meGet('/hour-entries/last'),
      await meGet('/events'),
      await request(testServer()).post('/api/me/hour-entries').set('Authorization', as(member)).send(entry(9, 8)),
      await request(testServer()).put(`/api/me/hour-entries/${added.id}`).set('Authorization', as(member)).send({ ...entry(5, 3, { comment: 'Vu' }), revision: rows[0].revision }),
    ]
    for (const res of responses) {
      expect(res.status).toBeLessThan(300)
      const body = JSON.stringify(res.body)
      expect(body).not.toContain(admin)
      expect(body).not.toContain(ADMIN_FIRST)
      expect(body).not.toContain(ADMIN_LAST)
      expect(body).not.toMatch(/createdBy|updatedBy|lastChange/)
    }
  })

  it('changedByAdmin : created, puis modified ; la mention reste quand l’admin auteur est supprimé', async () => {
    const added = (await adminPost(entry(5, 3))).body.data as AdminHoursEntryItem
    const mine = async () => ((await meGet('/hours')).body.data as MyHours).items.find((item) => item.id === added.id)

    expect(await mine()).toMatchObject({ changedByAdmin: { kind: 'created' } })

    await backdate(added.id)
    expect((await adminPut(added.id, entry(5, 3, { comment: 'Corrigé' }))).status).toBe(200)
    expect(await mine()).toMatchObject({ changedByAdmin: { kind: 'modified' } })

    await query('DELETE FROM users WHERE id = $1', [admin])
    expect(await rowOf(added.id)).toMatchObject({ created_by: null, updated_by: null })
    expect(await mine()).toMatchObject({ changedByAdmin: { kind: 'modified' } })
  })

  it('étape 0 : heure inconnue ou mal formée ⇒ 404 HOUR_ENTRY_NOT_FOUND en PUT et DELETE', async () => {
    const unknown = '00000000-0000-4000-8000-000000000000'
    const responses = [await adminPut('nope', entry(5, 3)), await adminDel('nope'), await adminPut(unknown, entry(5, 3)), await adminDel(unknown)]
    expect(responses.map((r) => [r.status, r.body.error.code])).toEqual(Array(4).fill([404, 'HOUR_ENTRY_NOT_FOUND']))
  })

  it('étape 0 : la cible est le propriétaire de la ligne (chevauchement et rattachement jugés pour lui)', async () => {
    const added = (await adminPost(entry(6, 5))).body.data as AdminHoursEntryItem
    await adminPost(entry(12, 10))
    // Une heure de l’admin lui-même sur la même plage ne gêne pas.
    await adminPost(entry(4, 2), admin)
    expect((await adminPut(added.id, entry(4, 2))).status).toBe(200)

    const overlap = await adminPut(added.id, entry(11, 9))
    expect([overlap.status, overlap.body.error.code]).toEqual([409, 'HOUR_ENTRY_OVERLAP'])

    const invited = await createEvent(member)
    const res = await adminPut(added.id, entry(4, 2, { eventId: invited }))
    expect(res.status).toBe(200)
    expect(await rowOf(added.id)).toMatchObject({ user_id: member, event_id: invited, updated_by: admin })
  })

  it('PUT d’un admin sur l’heure du membre : updated_by = l’admin ; une saisie identique n’écrit rien', async () => {
    const body = entry(5, 3, { comment: 'A' })
    const mine = (await request(testServer()).post('/api/me/hour-entries').set('Authorization', as(member)).send(body)).body
      .data as MyHoursItem
    await backdate(mine.id)
    const before = await rowOf(mine.id)

    const same = await adminPut(mine.id, body)
    expect(same.status).toBe(200)
    expect(await rowOf(mine.id)).toEqual(before)
    expect(same.body.data.lastChange).toMatchObject({ kind: 'created', by: { firstName: 'Test' } })

    const changed = await adminPut(mine.id, { ...body, comment: 'B' })
    expect(changed.body.data.lastChange).toMatchObject({ kind: 'modified', by: { firstName: ADMIN_FIRST } })
    expect(await rowOf(mine.id)).toMatchObject({ updated_by: admin, created_by: member })
  })

  it('DELETE : 204, la ligne disparaît', async () => {
    const added = (await adminPost(entry(5, 3))).body.data as AdminHoursEntryItem
    expect((await adminDel(added.id)).status).toBe(204)
    expect(await rowOf(added.id)).toBeUndefined()
  })

  it('aucun limiteur côté admin : 121 écritures d’une minute passent', async () => {
    const added = (await adminPost(entry(5, 3))).body.data as AdminHoursEntryItem
    for (let i = 0; i < 120; i++) {
      expect((await adminPut(added.id, entry(5, 3, { comment: `n° ${i}` }))).status).toBe(200)
    }
  })

  it('réservé aux administrateurs', async () => {
    const res = await request(testServer())
      .post(`/api/admin/users/${member}/hour-entries`)
      .set('Authorization', as(member))
      .send(entry(5, 3))
    expect(res.status).toBe(403)
  })

  it('GET /users/:id/hours : lignes du plus récent au plus ancien, auteur nommé ou « compte supprimé », mêmes totaux que /me/hours', async () => {
    const older = (await adminPost(entry(30, 28))).body.data as AdminHoursEntryItem
    const newer = (
      await request(testServer()).post('/api/me/hour-entries').set('Authorization', as(member)).send(entry(5, 3))
    ).body.data as MyHoursItem
    await query('UPDATE hour_entries SET updated_by = NULL WHERE id = $1', [older.id])

    const res = await adminGet(`/users/${member}/hours`)

    expect(res.status).toBe(200)
    const data = res.body.data as AdminMemberHours
    expect(data.items.map((item) => item.id)).toEqual([newer.id, older.id])
    expect(data.items[0]).toMatchObject({ lastChange: { kind: 'created', by: { firstName: 'Test', lastName: null } } })
    expect(data.items[1]).toMatchObject({ lastChange: { kind: 'created', by: null } })
    expect(data.totals).toEqual(((await meGet('/hours')).body.data as MyHours).totals)
  })

  it('GET /users/:id/{hours,events,hour-entries/last} : membre inconnu ou mal formé ⇒ 404 USER_NOT_FOUND', async () => {
    const unknown = '00000000-0000-4000-8000-000000000000'
    const paths = ['hours', 'events', 'hour-entries/last']
    for (const id of [unknown, 'x']) {
      for (const path of paths) {
        const res = await adminGet(`/users/${id}/${path}`)
        expect([res.status, res.body.error.code]).toEqual([404, 'USER_NOT_FOUND'])
      }
    }
  })

  it('GET /users/:id/events : événements publiés où le membre est invité, comme /me/events', async () => {
    const invited = await createEvent(member)
    await createEvent(member, false)
    await createEvent(null)

    const res = await adminGet(`/users/${member}/events`)

    expect(res.status).toBe(200)
    expect(res.body.data).toEqual((await meGet('/events')).body.data)
    expect(res.body.data.map((e: { uuid: string }) => e.uuid)).toEqual([invited])
  })

  it('GET /users/:id/hour-entries/last : dernière déclaration du membre lui-même, pas celle de l’admin', async () => {
    await request(testServer()).post('/api/me/hour-entries').set('Authorization', as(member)).send(entry(9, 8))
    await adminPost(entry(5, 2))

    const res = await adminGet(`/users/${member}/hour-entries/last`)
    expect(res.body.data).toEqual({ hourTypeId: typeId, durationMinutes: 60 })
  })

  it.each([
    ['/users/:id/hours', (id: string) => `/users/${id}/hours`],
    ['/users/:id/events', (id: string) => `/users/${id}/events`],
    ['/users/:id/hour-entries/last', (id: string) => `/users/${id}/hour-entries/last`],
    ['/hours/impact?userIds=', (id: string) => `/hours/impact?userIds=${id}`],
  ])('%s : canManageHoursOf est consulté pour le membre visé ; un refus vaut 404', async (_label, path) => {
    const policy = jest.spyOn(hoursPolicy, 'canManageHoursOf').mockReturnValue(false)

    const res = await adminGet(path(member))

    expect([res.status, res.body.error.code]).toEqual([404, 'USER_NOT_FOUND'])
    expect(policy).toHaveBeenCalledWith(expect.objectContaining({ userId: admin, role: 'admin' }), member)
  })

  it('écritures : un refus de canManageHoursOf vaut 404, ligne inchangée', async () => {
    const added = (await adminPost(entry(5, 3))).body.data as AdminHoursEntryItem
    const before = await rowOf(added.id)
    jest.spyOn(hoursPolicy, 'canManageHoursOf').mockReturnValue(false)

    const responses = [await adminPost(entry(9, 8)), await adminPut(added.id, entry(5, 3, { comment: 'x' })), await adminDel(added.id)]

    expect(responses.map((r) => [r.status, r.body.error.code])).toEqual([
      [404, 'USER_NOT_FOUND'],
      [404, 'HOUR_ENTRY_NOT_FOUND'],
      [404, 'HOUR_ENTRY_NOT_FOUND'],
    ])
    expect(await rowOf(added.id)).toEqual(before)
  })
})

describe('Heures déclarées — deux administrateurs modifiant l’un pour l’autre (connexions distinctes)', () => {
  const created: string[] = []
  afterEach(async () => {
    await query('DELETE FROM users WHERE id = ANY($1::uuid[])', [created.splice(0)])
  })

  it('PUT croisés simultanés : aucun interblocage', async () => {
    const [a, b] = [await createUser('admin'), await createUser('admin')]
    created.push(a, b)
    const typeId = await defaultTypeId()
    const body = (comment: string) => hourEntryInputSchema.parse({ hourTypeId: typeId, eventId: null, startTime: ago(5), endTime: ago(3), comment })
    const ofA = await createHourEntry({ userId: a, role: 'admin' }, a, body('a'), getMyHoursEntry)
    const ofB = await createHourEntry({ userId: b, role: 'admin' }, b, body('b'), getMyHoursEntry)

    const [forB, forA] = await Promise.all([
      updateHourEntry({ userId: a, role: 'admin' }, b, ofB.id, body('par a'), getMyHoursEntry, 1),
      updateHourEntry({ userId: b, role: 'admin' }, a, ofA.id, body('par b'), getMyHoursEntry, 1),
    ])
    expect([forB.source, forA.source]).toEqual(['entry', 'entry'])
    const rows = await query<{ id: string; updated_by: string }>('SELECT id, updated_by FROM hour_entries WHERE id = ANY($1::uuid[])', [[ofA.id, ofB.id]])
    expect(Object.fromEntries(rows.rows.map((r) => [r.id, r.updated_by]))).toEqual({ [ofA.id]: b, [ofB.id]: a })
  })
})
