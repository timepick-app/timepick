import request from 'supertest'
import jwt from 'jsonwebtoken'
import type {
  AdminHoursEntryItem,
  AdminMemberHours,
  HourEntriesValidationResult,
  HourEntryStatus,
  HoursTable,
  MyHours,
  MyHoursEntryItem,
  DeclaredHourEntries,
} from '@timepick/shared'
import { query } from '../../db'
import { ADVISORY_LOCKS } from '../../db/advisory-locks'
import pool from '../../db/pool'
import {
  createHourEntry,
  rejectHourEntry,
  updateHourEntry,
  validateHourEntries,
} from '../../services/hour-entries.service'
import { isValidationEnabled, setValidationEnabled } from '../../services/hour-validation.service'
import { remove as removeHourType } from '../../services/hour-types.service'
import { getAdminHoursEntry } from '../../services/hours.service'
import * as hoursPolicy from '../../services/hoursPolicy'
import { getMyHoursEntry } from '../../services/me.service'
import { hourEntryInputSchema } from '../../validators/hour-entries.validator'
import { sessionClaims } from '../helpers/auth'
import { testServer } from '../helpers/test-server'
import { rollbackTestTransaction, startTestTransaction } from '../helpers/transaction'

// Aucun message réel : l'e-mail part hors de la réponse. Validation après un refus : `reason` nul.
const mockSendReview = jest.fn()
jest.mock('../../services/email-send.service', () => ({
  ...jest.requireActual('../../services/email-send.service'),
  sendHourEntryReviewEmail: (data: unknown) => mockSendReview(data),
}))
beforeEach(() => {
  mockSendReview.mockReset().mockResolvedValue(true)
})

/**
 * Validation des heures déclarées : passages d'un état à l'autre, actions
 * d'administrateur, réglage, chevauchement, puis concurrence sur des connexions
 * distinctes (`withTransaction` réutilise sinon la transaction du test).
 */

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'
const HOUR = 3_600_000
const UNKNOWN = '00000000-0000-4000-8000-000000000000'
const ago = (hours: number): string => new Date(Date.now() - hours * HOUR).toISOString()
/** Réessaie une assertion : l'e-mail part après la réponse. */
async function waitUntil(assertion: () => void): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      return assertion()
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
  assertion()
}
const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

interface EntryRow {
  end_time: Date
  status: HourEntryStatus
  revision: number
  reviewed_by: string | null
  reviewed_at: Date | null
  rejection_reason: string | null
  updated_by: string | null
  updated_at: Date
  comment: string | null
}
const rowOf = async (id: string): Promise<EntryRow> =>
  (await query<EntryRow>('SELECT * FROM hour_entries WHERE id = $1', [id])).rows[0]

async function createUser(role: 'user' | 'admin', firstName = 'Test'): Promise<string> {
  const result = await query<{ id: string }>(
    'INSERT INTO users (email, first_name, last_name, role) VALUES ($1, $2, $3, $4) RETURNING id',
    [`hour-validation-${suffix()}@example.com`, firstName, 'Zorglub', role],
  )
  return result.rows[0].id
}
const defaultTypeId = async () => (await query<{ id: string }>('SELECT default_hour_type_id() AS id')).rows[0].id

const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, userId: string, role: 'user' | 'admin', body?: object) => {
  const token = jwt.sign({ ...sessionClaims(), userId, role }, JWT_SECRET, { expiresIn: '1h' })
  return request(testServer())[method](`/api${path}`).set('Authorization', `Bearer ${token}`).send(body)
}

describe('Validation des heures déclarées', () => {
  let member: string
  let admin: string
  let typeId: string

  const asMember = (method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object) => call(method, path, member, 'user', body)
  const asAdmin = (method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object) => call(method, path, admin, 'admin', body)
  const entry = (start: number, end: number, comment: string | null = null) => ({
    hourTypeId: typeId,
    eventId: null,
    startTime: ago(start),
    endTime: ago(end),
    comment,
  })
  const myHours = async () => (await asMember('get', '/me/hours')).body.data as MyHours
  const minutes = (totals: MyHours['totals']) => totals.find((t) => t.hourTypeId === typeId)!.total.minutes
  const reject = async (id: string, reason = 'Mauvaise date') =>
    asAdmin('post', `/admin/hour-entries/${id}/rejection`, { revision: (await rowOf(id)).revision, reason })
  /** Modification par le membre, à la révision actuelle. */
  const editOwn = async (id: string, body: object) =>
    asMember('put', `/me/hour-entries/${id}`, { ...body, revision: (await rowOf(id)).revision })
  const validate = async (...ids: string[]) =>
    (
      await asAdmin('post', '/admin/hour-entries/validation', {
        entries: await Promise.all(ids.map(async (id) => ({ id, revision: (await rowOf(id)).revision }))),
      })
    ).body.data as HourEntriesValidationResult

  /** Heure du membre dans l'état demandé, atteint par les actions réelles ; réglage activé. */
  async function entryIn(status: HourEntryStatus, body: object): Promise<string> {
    const id = (await asMember('post', '/me/hour-entries', body)).body.data.id as string
    if (status === 'validated') expect(await validate(id)).toEqual({ validated: 1, failures: [] })
    if (status === 'rejected') expect((await reject(id)).status).toBe(200)
    expect((await rowOf(id)).status).toBe(status)
    return id
  }

  beforeEach(async () => {
    await startTestTransaction()
    // « Mes heures » depuis le début, sans borne d'exercice.
    await query('UPDATE exercises SET is_reference = false')
    member = await createUser('user', 'Camille')
    admin = await createUser('admin', 'Adélaïde')
    typeId = await defaultTypeId()
  })
  afterEach(async () => {
    jest.restoreAllMocks()
    await rollbackTestTransaction()
  })

  it('instance neuve : réglage activé, l’heure du membre naît en attente, visible de lui et hors de ses totaux', async () => {
    const stored = await query<{ value: string }>(`SELECT value FROM app_config WHERE key = 'hour_entries_validation'`)
    expect(stored.rows).toEqual([{ value: 'true' }])

    const created = await asMember('post', '/me/hour-entries', entry(5, 3))
    expect(created.status).toBe(201)
    expect(created.body.data).toMatchObject({ status: 'pending', reviewedAt: null, rejectionReason: null })

    const hours = await myHours()
    expect(hours.validationRequired).toBe(true)
    expect([minutes(hours.totals), minutes(hours.pendingTotals)]).toEqual([0, 120])
    expect(hours.items).toEqual([created.body.data])
    expect(hours.unvalidatedEntries).toEqual([created.body.data])
  })

  it('le client n’impose ni statut ni révision', async () => {
    for (const extra of [{ status: 'validated' }, { revision: 1 }]) {
      const res = await asMember('post', '/me/hour-entries', { ...entry(5, 3), ...extra })
      expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR'])
    }
    const byAdmin = await asAdmin('post', `/admin/users/${member}/hour-entries`, { ...entry(5, 3), status: 'pending' })
    expect(byAdmin.status).toBe(400)
  })

  describe('passages d’un état à l’autre', () => {
    const STATES: HourEntryStatus[] = ['pending', 'validated', 'rejected']

    it.each(STATES)('réglage activé, heure %s : le membre la modifie ⇒ en attente, décision effacée, motif gardé pour l’admin', async (from) => {
      const body = entry(5, 3)
      const id = await entryIn(from, body)

      const res = await editOwn(id, { ...body, comment: 'corrigé' })

      expect(res.status).toBe(200)
      expect(res.body.data).toMatchObject({ status: 'pending', reviewedAt: null, rejectionReason: null, comment: 'corrigé' })
      const reason = from === 'rejected' ? 'Mauvaise date' : null
      expect(await rowOf(id)).toMatchObject({ status: 'pending', reviewed_by: null, reviewed_at: null, rejection_reason: reason })
      const queue = (await asAdmin('get', '/admin/hour-entries?status=pending&limit=100')).body.data as DeclaredHourEntries
      expect(queue.entries.find((item) => item.id === id)).toMatchObject({ rejectionReason: reason, review: null })
    })

    it.each(STATES.flatMap((from) => (['membre', 'administrateur'] as const).map((who) => [from, who] as const)))(
      'heure %s enregistrée sans changement par le %s : rien n’est écrit',
      async (from, who) => {
        const body = entry(5, 3, 'texte')
        const id = await entryIn(from, body)
        const before = await rowOf(id)

        const res =
          who === 'membre'
            ? await editOwn(id, body)
            : await asAdmin('put', `/admin/hour-entries/${id}`, { ...body, revision: before.revision })

        expect(res.status).toBe(200)
        expect(res.body.data.status).toBe(from)
        expect(await rowOf(id)).toEqual(before)
      },
    )

    it.each(STATES)('heure %s modifiée par un administrateur ⇒ validée d’office, décision et motif effacés', async (from) => {
      const body = entry(5, 3)
      const id = await entryIn(from, body)

      const res = await asAdmin('put', `/admin/hour-entries/${id}`, {
        ...body,
        comment: 'corrigé',
        revision: (await rowOf(id)).revision,
      })

      expect(res.body.data).toMatchObject({ status: 'validated', review: null, rejectionReason: null })
      expect(await rowOf(id)).toMatchObject({ status: 'validated', reviewed_by: null, reviewed_at: null, rejection_reason: null })
    })

    it.each(['pending', 'rejected'] as const)('heure %s validée par un administrateur : auteur et date, motif effacé', async (from) => {
      const id = await entryIn(from, entry(5, 3))

      expect(await validate(id)).toEqual({ validated: 1, failures: [] })

      expect(await rowOf(id)).toMatchObject({
        status: 'validated',
        reviewed_by: admin,
        reviewed_at: expect.any(Date),
        rejection_reason: null,
      })
    })

    it.each(['pending', 'validated'] as const)('heure %s refusée : auteur, date et motif ; hors des deux totaux', async (from) => {
      const id = await entryIn(from, entry(5, 3))

      const res = await reject(id, '  Ligne 1\r\nLigne 2 ')

      expect(res.status).toBe(200)
      expect(res.body.data).toMatchObject({
        status: 'rejected',
        rejectionReason: 'Ligne 1\nLigne 2',
        review: { at: expect.any(String), by: { firstName: 'Adélaïde', lastName: 'Zorglub' } },
      })
      const hours = await myHours()
      expect([minutes(hours.totals), minutes(hours.pendingTotals)]).toEqual([0, 0])
      expect(hours.items).toEqual([expect.objectContaining({ id, status: 'rejected', rejectionReason: 'Ligne 1\nLigne 2' })])
    })

    it('refus : un seul e-mail au membre, sans nom d’administrateur ; rien pour une validation ni pour un second refus', async () => {
      await query(`INSERT INTO hour_types (name, code, color, position) SELECT 'Type e-mail', 'ZQ', color, 99 FROM hour_types LIMIT 1`)
      const id = await entryIn('validated', entry(5, 3))
      expect(mockSendReview).not.toHaveBeenCalled()

      const res = await reject(id, 'Ligne 1\nLigne 2')
      await reject(id, 'encore')

      await waitUntil(() => expect(mockSendReview).toHaveBeenCalledTimes(1))
      const { startTime, endTime } = res.body.data as AdminHoursEntryItem
      const typeName = (await query<{ name: string }>('SELECT name FROM hour_types WHERE id = $1', [typeId])).rows[0].name
      expect(mockSendReview).toHaveBeenCalledWith({
        userEmail: expect.stringMatching(/^hour-validation-/),
        userFirstName: 'Camille',
        userLastName: 'Zorglub',
        startTime: new Date(startTime),
        endTime: new Date(endTime),
        hourTypeName: typeName,
        reason: 'Ligne 1\nLigne 2',
      })
    })

    it.each(['décision', 'modification'] as const)('heure refusée validée par un administrateur (%s) : le membre en est prévenu une fois', async (by) => {
      const body = entry(5, 3)
      const id = await entryIn('rejected', body)
      await waitUntil(() => expect(mockSendReview).toHaveBeenCalledTimes(1))
      mockSendReview.mockClear()

      if (by === 'décision') expect((await validate(id)).validated).toBe(1)
      else
        await asAdmin('put', `/admin/hour-entries/${id}`, { ...entry(6, 3), revision: (await rowOf(id)).revision })

      expect(await rowOf(id)).toMatchObject({ status: 'validated' })
      await waitUntil(() => expect(mockSendReview).toHaveBeenCalledTimes(1))
      expect(mockSendReview).toHaveBeenCalledWith(
        expect.objectContaining({ userFirstName: 'Camille', reason: null, endTime: (await rowOf(id)).end_time }),
      )
    })

    it('un administrateur valide sa propre heure refusée, lue dans « Mes heures » : aucun e-mail', async () => {
      const own = (await asAdmin('post', '/me/hour-entries', entry(5, 3))).body.data.id as string
      await reject(own)
      await waitUntil(() => expect(mockSendReview).toHaveBeenCalledTimes(1))
      const { unvalidatedEntries } = (await asAdmin('get', '/me/hours')).body.data as MyHours
      const { revision } = unvalidatedEntries.find(({ id }) => id === own)!

      const res = await asAdmin('post', '/admin/hour-entries/validation', { entries: [{ id: own, revision }] })
      expect(res.body.data).toEqual({ validated: 1, failures: [] })
      // Refus suivant : son e-mail, attendu, prouve que la validation n’en a pas envoyé avant lui.
      await entryIn('rejected', entry(9, 8))
      await waitUntil(() => expect(mockSendReview).toHaveBeenCalledTimes(2))
      expect(mockSendReview).not.toHaveBeenCalledWith(expect.objectContaining({ reason: null }))
    })

    it('heure refusée puis corrigée par le membre : sa validation n’envoie rien', async () => {
      const id = await entryIn('rejected', entry(5, 3))
      await waitUntil(() => expect(mockSendReview).toHaveBeenCalledTimes(1))
      await editOwn(id, entry(6, 3))
      expect((await validate(id)).validated).toBe(1)
      // Refus suivant : son e-mail, attendu, prouve que la validation n’en a pas envoyé avant lui.
      await entryIn('rejected', entry(9, 8))
      await waitUntil(() => expect(mockSendReview).toHaveBeenCalledTimes(2))
      expect(mockSendReview).not.toHaveBeenCalledWith(expect.objectContaining({ reason: null }))
    })

    it('relire une déclaration : état actuel et membre ; supprimée ⇒ 404 ; réservé aux administrateurs', async () => {
      const id = await entryIn('rejected', entry(5, 3))
      expect((await asAdmin('get', `/admin/hour-entries/${id}`)).body.data).toMatchObject({
        id,
        status: 'rejected',
        rejectionReason: 'Mauvaise date',
        revision: (await rowOf(id)).revision,
        review: { by: { firstName: expect.any(String) } },
        member: { id: member, firstName: 'Camille' },
      })
      expect((await asMember('get', `/admin/hour-entries/${id}`)).status).toBe(403)
      await asAdmin('delete', `/admin/hour-entries/${id}?revision=${(await rowOf(id)).revision}`)
      const gone = await asAdmin('get', `/admin/hour-entries/${id}`)
      expect([gone.status, gone.body.error.code]).toEqual([404, 'HOUR_ENTRY_NOT_FOUND'])
    })

    it('un seul type d’heures : l’e-mail ne le nomme pas', async () => {
      await query('DELETE FROM hour_types WHERE id <> default_hour_type_id()')
      await entryIn('rejected', entry(5, 3))
      await waitUntil(() => expect(mockSendReview).toHaveBeenCalledWith(expect.objectContaining({ hourTypeName: null })))
    })

    it.each([
      ['non envoyé', () => mockSendReview.mockResolvedValue(false)],
      ['en erreur', () => mockSendReview.mockRejectedValue(new Error('SMTP indisponible'))],
    ])('e-mail %s : le refus reste enregistré, l’échec est journalisé', async (_label, fail) => {
      const log = jest.spyOn(console, 'error').mockImplementation(() => undefined)
      fail()
      const id = await entryIn('rejected', entry(5, 3))
      await waitUntil(() =>
        expect(log).toHaveBeenCalledWith('[HourEntries] E-mail de refus non envoyé :', expect.objectContaining({ entryId: id })),
      )
    })

    it.each(['validated', 'rejected'] as const)('heure déjà %s, même décision : 409 HOUR_ENTRY_ALREADY_REVIEWED, rien n’est écrit', async (from) => {
      const id = await entryIn(from, entry(5, 3))
      const before = await rowOf(id)

      if (from === 'rejected') {
        const res = await reject(id, 'autre motif')
        expect([res.status, res.body.error.code]).toEqual([409, 'HOUR_ENTRY_ALREADY_REVIEWED'])
      } else {
        expect((await validate(id)).failures).toMatchObject([{ id, code: 'HOUR_ENTRY_ALREADY_REVIEWED' }])
      }
      expect(await rowOf(id)).toEqual(before)
    })

    it('un administrateur, pour un membre comme pour lui-même : validée d’office, sans décision', async () => {
      const forMember = await asAdmin('post', `/admin/users/${member}/hour-entries`, entry(5, 3))
      const own = await asAdmin('post', '/me/hour-entries', entry(5, 3))
      const edited = await asAdmin('put', `/me/hour-entries/${own.body.data.id}`, { ...entry(6, 3), revision: own.body.data.revision })

      expect([forMember, own, edited].map((res) => res.body.data.status)).toEqual(['validated', 'validated', 'validated'])
      expect(forMember.body.data.review).toBeNull()
      expect((await asAdmin('get', '/me/hours')).body.data.validationRequired).toBe(false)
    })

    it.each(STATES)('réglage désactivé, heure %s : le membre la modifie ⇒ validée', async (from) => {
      const body = entry(5, 3)
      const id = await entryIn(from, body)
      // Posé directement : la désactivation par le service validerait l'heure en attente.
      await query(`UPDATE app_config SET value = 'false' WHERE key = 'hour_entries_validation'`)

      const unchanged = await editOwn(id, body)
      expect(unchanged.body.data.status).toBe(from)
      const res = await editOwn(id, { ...body, comment: 'corrigé' })
      expect(res.body.data.status).toBe('validated')
      expect(await rowOf(id)).toMatchObject({ reviewed_by: null, reviewed_at: null, rejection_reason: null })

      const created = await asMember('post', '/me/hour-entries', entry(9, 8))
      expect(created.body.data.status).toBe('validated')
      expect((await myHours()).validationRequired).toBe(false)
    })
  })

  it('une heure validée passe du total en attente au total validé', async () => {
    const id = await entryIn('pending', entry(5, 3))
    await entryIn('pending', entry(10, 9))
    await validate(id)
    const hours = await myHours()
    expect([minutes(hours.totals), minutes(hours.pendingTotals)]).toEqual([120, 60])
  })

  it('valider ou refuser ne change ni l’auteur ni la date de modification', async () => {
    const id = await entryIn('pending', entry(5, 3))
    await query(
      `UPDATE hour_entries SET created_at = created_at - INTERVAL '1 hour', updated_at = updated_at - INTERVAL '1 hour' WHERE id = $1`,
      [id],
    )
    const before = await rowOf(id)

    await validate(id)
    await reject(id)

    expect(await rowOf(id)).toMatchObject({ updated_by: member, updated_at: before.updated_at })
    expect((await myHours()).unvalidatedEntries[0].changedByAdmin).toBeNull()
  })

  it('le membre voit la date et le motif du refus, jamais l’administrateur', async () => {
    await entryIn('rejected', entry(5, 3))
    const res = await asMember('get', '/me/hours')
    expect((res.body.data as MyHours).unvalidatedEntries[0]).toMatchObject({
      status: 'rejected',
      reviewedAt: expect.any(String),
      rejectionReason: 'Mauvaise date',
    })
    for (const secret of [admin, 'Adélaïde', 'reviewedBy', 'reviewed_by', '"review"']) expect(res.text).not.toContain(secret)
  })

  it('administrateur supprimé : le refus reste, sans nom', async () => {
    const id = await entryIn('rejected', entry(5, 3))
    const other = await createUser('admin')
    await query('DELETE FROM users WHERE id = $1', [admin])

    const res = await call('get', `/admin/users/${member}/hours`, other, 'admin')
    expect((res.body.data as AdminMemberHours).items[0]).toMatchObject({
      id,
      status: 'rejected',
      rejectionReason: 'Mauvaise date',
      review: { at: expect.any(String), by: null },
    })
  })

  it('panneau admin : en attente et refusées hors de l’exercice affiché données à part, sans doublon ; validables', async () => {
    const exercise = await query<{ id: string }>(
      `INSERT INTO exercises (name, starts_on, ends_on) VALUES ($1, CURRENT_DATE - 30, CURRENT_DATE + 1) RETURNING id`,
      [`Validation ${suffix()}`],
    )
    const inside = await entryIn('rejected', entry(5, 3))
    const outside = await entryIn('rejected', entry(40_000, 39_999))
    const waiting = await entryIn('pending', entry(50_000, 49_999))
    await entryIn('validated', entry(45_000, 44_999))
    const read = async (query = '') =>
      (await asAdmin('get', `/admin/users/${member}/hours${query}`)).body.data as AdminMemberHours

    const shown = await read(`?exerciseId=${exercise.rows[0].id}`)
    expect(shown.items.map(({ id }) => id)).toEqual([inside])
    expect(shown.unvalidatedElsewhere).toMatchObject([{ id: outside, status: 'rejected', rejectionReason: 'Mauvaise date' }, { id: waiting, status: 'pending' }])
    // Sans exercice, tout est déjà dans la liste.
    expect((await read()).unvalidatedElsewhere).toEqual([])

    expect(await validate(outside, waiting)).toEqual({ validated: 2, failures: [] })
    expect((await read(`?exerciseId=${exercise.rows[0].id}`)).unvalidatedElsewhere).toEqual([])
  })

  it('remplacer un type d’heures augmente la révision', async () => {
    const other = await query<{ id: string }>(
      `INSERT INTO hour_types (name, code, color, position) VALUES ($1, 'ZQ', 'amber', 99) RETURNING id`,
      [`Validation ${suffix()}`],
    )
    const id = await entryIn('pending', { ...entry(5, 3), hourTypeId: other.rows[0].id })
    const { revision } = await rowOf(id)

    await removeHourType(other.rows[0].id, typeId)

    expect((await rowOf(id)).revision).toBe(revision + 1)
  })

  describe('file, compteur et droits', () => {
    it('déclarations : filtre de statut, recherche par nom complet, tri et pages, tous les exercices et hors exercice ; compteur des seules en attente', async () => {
      await query('DELETE FROM exercises')
      const recent = await entryIn('pending', entry(5, 3))
      const old = await entryIn('pending', entry(40_000, 39_999))
      const validated = await entryIn('validated', entry(9, 8))
      const rejected = await entryIn('rejected', entry(15, 11))
      const list = async (params: string) => {
        const { entries, total } = (await asAdmin('get', `/admin/hour-entries?${params}`)).body.data as DeclaredHourEntries
        return { ids: entries.map(({ id }) => id), total }
      }

      expect(await list('search=camille%20ZORG')).toEqual({ ids: [recent, validated, rejected, old], total: 4 })
      expect(await list('search=Zorglub&status=rejected,validated&order=asc')).toEqual({ ids: [rejected, validated], total: 2 })
      expect(await list('search=Zorglub&sort=durationMinutes&limit=1')).toEqual({ ids: [rejected], total: 4 })
      expect(await list('search=Zorglub&limit=3&page=2')).toEqual({ ids: [old], total: 4 })
      expect(await list('search=%25')).toEqual({ ids: [], total: 0 })
      for (const params of ['status=autre', 'sort=email', 'limit=101', 'page=0']) {
        expect((await asAdmin('get', `/admin/hour-entries?${params}`)).status).toBe(400)
      }

      const queue = (await asAdmin('get', '/admin/hour-entries?status=pending&order=asc')).body.data as DeclaredHourEntries
      const count = (await asAdmin('get', '/admin/hour-entries/pending/count')).body.data

      expect(queue.entries.map(({ id }) => id)).toEqual([old, recent])
      expect(queue.entries[0]).toMatchObject({
        member: { id: member, firstName: 'Camille', lastName: 'Zorglub' },
        status: 'pending',
        revision: 1,
      })
      expect(queue.hourTypes.map(({ id }) => id)).toContain(typeId)
      expect(count).toEqual({ count: 2 })
    })

    it('tableau : un membre qui n’a que des heures en attente ou refusées n’y figure pas', async () => {
      const exercise = await query<{ id: string }>(
        `INSERT INTO exercises (name, starts_on, ends_on) VALUES ($1, CURRENT_DATE - 30, CURRENT_DATE + 1) RETURNING id`,
        [`Validation ${suffix()}`],
      )
      await entryIn('pending', entry(5, 3))
      await entryIn('pending', entry(40_000, 39_999))
      await entryIn('rejected', entry(9, 8))

      const table = (await asAdmin('get', `/admin/hours?exerciseId=${exercise.rows[0].id}`)).body.data as HoursTable

      expect(table.rows.some((row) => row.userId === member)).toBe(false)
    })

    it.each([
      ['get', '/admin/hour-entries'],
      ['get', '/admin/hour-entries/pending/count'],
      ['post', '/admin/hour-entries/validation'],
      ['post', `/admin/hour-entries/${UNKNOWN}/rejection`],
      ['get', '/admin/hours/validation'],
      ['put', '/admin/hours/validation'],
    ] as const)('%s %s : interdit à un membre', async (method, path) => {
      expect((await asMember(method, path, {})).status).toBe(403)
    })

    it('canManageHoursOf est consulté pour le membre ; un refus vaut « heure introuvable », rien n’est écrit', async () => {
      const id = await entryIn('pending', entry(5, 3))
      const before = await rowOf(id)
      const policy = jest.spyOn(hoursPolicy, 'canManageHoursOf').mockReturnValue(false)

      expect((await reject(id)).body.error.code).toBe('HOUR_ENTRY_NOT_FOUND')
      expect((await validate(id)).failures).toMatchObject([{ id, code: 'HOUR_ENTRY_NOT_FOUND' }])

      expect(policy).toHaveBeenCalledWith(expect.objectContaining({ userId: admin }), member)
      expect(await rowOf(id)).toEqual(before)
    })

    it('membre désinvité, événement supprimé : l’heure en attente peut toujours être validée', async () => {
      const event = (await query<{ id: string }>(`INSERT INTO events (name, is_published) VALUES ($1, true) RETURNING id`, [suffix()])).rows[0].id
      await query('INSERT INTO event_users (event_id, user_id) VALUES ($1, $2)', [event, member])
      const id = await entryIn('pending', { ...entry(5, 3), eventId: event })
      await query('DELETE FROM events WHERE id = $1', [event])
      expect(await validate(id)).toEqual({ validated: 1, failures: [] })
    })
  })

  describe('corps refusés', () => {
    it.each([
      ['motif absent', {}],
      ['motif vide', { reason: ' \n ' }],
      ['motif de 501 caractères', { reason: 'x'.repeat(501) }],
      ['statut ajouté', { reason: 'x', status: 'validated' }],
    ])('refus : %s ⇒ 400', async (_label, body) => {
      const id = await entryIn('pending', entry(5, 3))
      const res = await asAdmin('post', `/admin/hour-entries/${id}/rejection`, { revision: 1, ...body })
      expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR'])
    })

    it('refus : motif de 500 caractères accepté ; identifiant mal formé ou inconnu ⇒ 404', async () => {
      const id = await entryIn('pending', entry(5, 3))
      expect((await reject(id, 'x'.repeat(500))).status).toBe(200)
      for (const unknown of ['x', UNKNOWN]) {
        const res = await asAdmin('post', `/admin/hour-entries/${unknown}/rejection`, { revision: 1, reason: 'x' })
        expect([res.status, res.body.error.code]).toEqual([404, 'HOUR_ENTRY_NOT_FOUND'])
      }
    })

    it.each([
      ['lot vide', []],
      ['101 déclarations', Array.from({ length: 101 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, revision: 1 }))],
      ['déclaration en double', [{ id: UNKNOWN, revision: 1 }, { id: UNKNOWN, revision: 1 }]],
      ['révision absente', [{ id: UNKNOWN }]],
    ])('validation : %s ⇒ 400', async (_label, entries) => {
      const res = await asAdmin('post', '/admin/hour-entries/validation', { entries })
      expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR'])
    })

    it('modification sans révision ⇒ 400, membre comme administrateur', async () => {
      const id = await entryIn('pending', entry(5, 3))
      expect((await asMember('put', `/me/hour-entries/${id}`, entry(6, 3))).status).toBe(400)
      expect((await asAdmin('put', `/admin/hour-entries/${id}`, entry(6, 3))).status).toBe(400)
    })
  })

  describe('révision affichée et validation groupée', () => {
    it('formulaire d’administrateur périmé : 409 HOUR_ENTRY_CHANGED, la correction du membre est gardée, en attente', async () => {
      const body = entry(5, 3)
      const id = await entryIn('pending', body)
      const { revision } = await rowOf(id)
      await editOwn(id, { ...body, comment: 'du membre' })

      const res = await asAdmin('put', `/admin/hour-entries/${id}`, { ...body, comment: 'de l’admin', revision })

      expect([res.status, res.body.error.code]).toEqual([409, 'HOUR_ENTRY_CHANGED'])
      expect(res.body.error.message).toContain('en attente de validation')
      expect(await rowOf(id)).toMatchObject({ status: 'pending', comment: 'du membre' })
    })

    it.each(['true', 'false'])('page du membre périmée (validation exigée : %s) : 409, la correction de l’administrateur est gardée', async (enabled) => {
      const id = await entryIn('validated', entry(5, 3))
      const { revision } = await rowOf(id)
      await asAdmin('put', `/admin/hour-entries/${id}`, { ...entry(4.5, 3, 'de l’admin'), revision })
      await query(`UPDATE app_config SET value = $1 WHERE key = 'hour_entries_validation'`, [enabled])

      const res = await asMember('put', `/me/hour-entries/${id}`, { ...entry(5, 3, 'du membre'), revision })

      expect([res.status, res.body.error.code]).toEqual([409, 'HOUR_ENTRY_CHANGED'])
      expect(await rowOf(id)).toMatchObject({ status: 'validated', comment: 'de l’admin' })
    })

    it('réponse perdue puis nouvel essai : 200, rien n’est réécrit ; refusée entre-temps : 409', async () => {
      const id = await entryIn('pending', entry(5, 3))
      const { revision } = await rowOf(id)
      const sent = { ...entry(6, 3, 'corrigé'), revision }
      await asMember('put', `/me/hour-entries/${id}`, sent)
      const saved = await rowOf(id)

      const retry = await asMember('put', `/me/hour-entries/${id}`, sent)
      expect([retry.status, retry.body.data.revision]).toEqual([200, saved.revision])
      expect(await rowOf(id)).toEqual(saved)

      await reject(id)
      const late = await asMember('put', `/me/hour-entries/${id}`, sent)
      expect([late.status, late.body.error.code]).toEqual([409, 'HOUR_ENTRY_CHANGED'])
    })

    it('formulaire d’administrateur périmé, même saisie que le membre : 409, l’heure n’est pas dite validée', async () => {
      const id = await entryIn('pending', entry(5, 3))
      const { revision } = await rowOf(id)
      const same = entry(6, 3, 'corrigé')
      await editOwn(id, same)
      const res = await asAdmin('put', `/admin/hour-entries/${id}`, { ...same, revision })
      expect([res.status, res.body.error.code]).toEqual([409, 'HOUR_ENTRY_CHANGED'])
      expect((await rowOf(id)).status).toBe('pending')
    })

    it.each(['membre', 'administrateur'] as const)('suppression par le %s depuis une page périmée : 409, l’heure reste ; révision obligatoire', async (who) => {
      const id = await entryIn('rejected', entry(5, 3))
      const { revision } = await rowOf(id)
      await asAdmin('put', `/admin/hour-entries/${id}`, { ...entry(4.5, 3), revision })
      const del = (search: string) =>
        who === 'membre' ? asMember('delete', `/me/hour-entries/${id}${search}`) : asAdmin('delete', `/admin/hour-entries/${id}${search}`)

      const res = await del(`?revision=${revision}`)
      expect([res.status, res.body.error.code]).toEqual([409, 'HOUR_ENTRY_CHANGED'])
      expect((await del('')).status).toBe(400)
      expect((await rowOf(id)).status).toBe('validated')
      expect((await del(`?revision=${revision + 1}`)).status).toBe(204)
    })

    it('une heure en conflit, une modifiée et une supprimée ne bloquent pas les autres', async () => {
      const ok = await entryIn('pending', entry(5, 3))
      const conflicting = await entryIn('rejected', entry(10, 8))
      await entryIn('pending', entry(9, 7))
      const changed = await entryIn('pending', entry(14, 13))
      const last = await entryIn('pending', entry(20, 19))

      const res = await asAdmin('post', '/admin/hour-entries/validation', {
        entries: [
          { id: conflicting, revision: (await rowOf(conflicting)).revision },
          { id: ok, revision: 1 },
          { id: changed, revision: 7 },
          { id: UNKNOWN, revision: 1 },
          { id: last, revision: 1 },
        ],
      })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual({
        validated: 2,
        failures: [
          {
            id: conflicting,
            code: 'HOUR_ENTRY_OVERLAP',
            message: expect.stringContaining('en attente de validation'),
            conflict: expect.objectContaining({ source: 'entry', status: 'pending' }),
          },
          { id: changed, code: 'HOUR_ENTRY_CHANGED', message: expect.any(String), conflict: null },
          { id: UNKNOWN, code: 'HOUR_ENTRY_NOT_FOUND', message: expect.any(String), conflict: null },
        ],
      })
      expect(await Promise.all([ok, last, conflicting, changed].map(async (id) => (await rowOf(id)).status))).toEqual([
        'validated',
        'validated',
        'rejected',
        'pending',
      ])
    })
  })

  describe('chevauchement', () => {
    /** Créneau passé où le membre est inscrit. */
    async function bookSlot(start: number, end: number, absent = false): Promise<void> {
      const event = await query<{ id: string }>(`INSERT INTO events (name, is_published) VALUES ($1, true) RETURNING id`, [`Créneau ${suffix()}`])
      const slot = await query<{ id: string }>(
        'INSERT INTO slots (event_id, start_time, end_time, capacity) VALUES ($1, $2, $3, 5) RETURNING id',
        [event.rows[0].id, ago(start), ago(end)],
      )
      await query('INSERT INTO bookings (slot_id, user_id, is_absent) VALUES ($1, $2, $3)', [slot.rows[0].id, member, absent])
    }

    it('une heure en attente bloque la période, une heure refusée non ; la renvoyer refait le contrôle', async () => {
      const body = entry(6, 4)
      const rejected = await entryIn('rejected', body)
      const replacement = await asMember('post', '/me/hour-entries', entry(5, 3))
      expect(replacement.status).toBe(201)

      const resent = await editOwn(rejected, { ...body, comment: 'corrigé' })
      expect([resent.status, resent.body.error.code]).toEqual([409, 'HOUR_ENTRY_OVERLAP'])
      expect(resent.body.error.details).toMatchObject({ source: 'entry', status: 'pending' })
      // Sans changement : sans effet, pas de refus.
      expect((await editOwn(rejected, body)).body.data.status).toBe('rejected')
    })

    it('présence rétablie après la déclaration : la validation est refusée, avec le créneau en conflit', async () => {
      await bookSlot(5, 3, true)
      const id = await entryIn('pending', entry(5, 4))
      await query('UPDATE bookings SET is_absent = false WHERE user_id = $1', [member])

      expect((await validate(id)).failures).toMatchObject([
        { id, code: 'HOUR_ENTRY_OVERLAP', conflict: { source: 'booking', status: 'validated' } },
      ])
      expect((await rowOf(id)).status).toBe('pending')
      // Un refus, lui, ne contrôle pas la période.
      expect((await reject(id)).status).toBe(200)
    })

    it('inscription par un administrateur : bloquée par une heure en attente, pas par une heure refusée', async () => {
      const event = await query<{ id: string }>(`INSERT INTO events (name, is_published) VALUES ($1, true) RETURNING id`, [`Inscription ${suffix()}`])
      const slot = await query<{ id: string }>(
        'INSERT INTO slots (event_id, start_time, end_time, capacity) VALUES ($1, $2, $3, 5) RETURNING id',
        [event.rows[0].id, ago(5), ago(3)],
      )
      const id = await entryIn('pending', entry(5, 4))
      const book = () => asAdmin('post', `/admin/slots/${slot.rows[0].id}/bookings`, { userId: member, notify: false })

      const blocked = await book()
      expect([blocked.status, blocked.body.error.code]).toEqual([409, 'HOUR_ENTRY_OVERLAP'])
      expect(blocked.body.error.message).toContain('en attente de validation')

      await reject(id)
      expect((await book()).status).toBe(201)
    })
  })

  describe('réglage', () => {
    it('désactiver valide toutes les heures en attente, même en chevauchement ; les refusées le restent', async () => {
      const pending = await entryIn('pending', entry(5, 3))
      const overlapping = await entryIn('pending', entry(9, 8))
      const rejected = await entryIn('rejected', entry(12, 11))
      await query('UPDATE hour_entries SET start_time = $2, end_time = $3 WHERE id = $1', [overlapping, ago(5), ago(4)])
      expect((await asAdmin('get', '/admin/hours/validation')).body.data).toEqual({ enabled: true, pendingEntries: 2 })

      const res = await asAdmin('put', '/admin/hours/validation', { enabled: false })

      expect(res.body.data).toEqual({ enabled: false, validated: 2 })
      for (const id of [pending, overlapping]) {
        expect(await rowOf(id)).toMatchObject({ status: 'validated', reviewed_by: admin, reviewed_at: expect.any(Date) })
      }
      expect((await rowOf(rejected)).status).toBe('rejected')
      expect((await asAdmin('get', '/admin/hours/validation')).body.data).toEqual({ enabled: false, pendingEntries: 0 })

      expect((await asAdmin('put', '/admin/hours/validation', { enabled: true })).body.data).toEqual({ enabled: true, validated: 0 })
      expect((await asMember('post', '/me/hour-entries', entry(2, 1))).body.data.status).toBe('pending')
    })

    it('corps invalide ⇒ 400', async () => {
      expect((await asAdmin('put', '/admin/hours/validation', { enabled: 'non' })).status).toBe(400)
    })
  })
})

describe('Validation des heures déclarées — concurrence (connexions distinctes)', () => {
  const users: string[] = []
  let member: string
  let admins: Array<{ userId: string; role: 'admin' }>
  let typeId: string

  const input = (start: number, end: number, comment: string | null = null) =>
    hourEntryInputSchema.parse({ hourTypeId: typeId, eventId: null, startTime: ago(start), endTime: ago(end), comment })
  const declare = (start: number, end: number) =>
    createHourEntry({ userId: member, role: 'user' }, member, input(start, end), getMyHoursEntry)

  /**
   * Lance `actions` dans l'ordre pendant que la ligne du membre est verrouillée,
   * attend que chacune soit en attente, puis relâche : PostgreSQL les sert dans
   * leur ordre d'arrivée.
   */
  async function queued(...actions: Array<() => Promise<unknown>>): Promise<PromiseSettledResult<unknown>[]> {
    const blocker = await pool.connect()
    try {
      await blocker.query('BEGIN')
      await blocker.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [member])
      const running: Promise<unknown>[] = []
      for (const action of actions) {
        const promise = action()
        promise.catch(() => undefined)
        running.push(promise)
        await waitForBlocked(running.length)
      }
      await blocker.query('COMMIT')
      return await Promise.allSettled(running)
    } finally {
      await blocker.query('ROLLBACK')
      blocker.release()
    }
  }

  async function waitForBlocked(expected: number): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { rows } = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      )
      if (rows[0].n >= expected) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error(`${expected} transaction(s) en attente d'un verrou attendue(s)`)
  }

  beforeEach(async () => {
    member = await createUser('user')
    admins = [
      { userId: await createUser('admin'), role: 'admin' },
      { userId: await createUser('admin'), role: 'admin' },
    ]
    users.push(member, ...admins.map(({ userId }) => userId))
    typeId = await defaultTypeId()
  })
  afterEach(async () => {
    await query(`UPDATE app_config SET value = 'true' WHERE key = 'hour_entries_validation'`)
    await query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users.splice(0)])
  })

  it('le membre modifie juste avant la validation : la décision est refusée, sa correction reste en attente', async () => {
    const { id } = await declare(5, 3)
    const [, validation] = await queued(
      () => updateHourEntry({ userId: member, role: 'user' }, member, id, input(6, 3), getMyHoursEntry, 1),
      () => validateHourEntries(admins[0], [{ id, revision: 1 }]),
    )
    expect(validation).toMatchObject({ value: { validated: 0, failures: [{ id, code: 'HOUR_ENTRY_CHANGED' }] } })
    expect(await rowOf(id)).toMatchObject({ status: 'pending', revision: 2 })
  })

  it('le membre modifie juste après la validation : refusé, il n’a pas vu la décision', async () => {
    const { id } = await declare(5, 3)
    const [validation, update] = await queued(
      () => validateHourEntries(admins[0], [{ id, revision: 1 }]),
      () => updateHourEntry({ userId: member, role: 'user' }, member, id, input(6, 3), getMyHoursEntry, 1),
    )
    expect(validation).toMatchObject({ value: { validated: 1 } })
    expect(update).toMatchObject({ status: 'rejected', reason: { code: 'HOUR_ENTRY_CHANGED' } })
    expect(await rowOf(id)).toMatchObject({ status: 'validated', reviewed_by: admins[0].userId })
  })

  it('formulaire admin enregistré pendant la correction du membre : refusé', async () => {
    const { id } = await declare(5, 3)
    const [, save] = await queued(
      () => updateHourEntry({ userId: member, role: 'user' }, member, id, input(6, 3, 'membre'), getMyHoursEntry, 1),
      () => updateHourEntry(admins[0], member, id, input(5, 3, 'admin'), getAdminHoursEntry, 1),
    )
    expect(save).toMatchObject({ status: 'rejected', reason: { code: 'HOUR_ENTRY_CHANGED' } })
    expect(await rowOf(id)).toMatchObject({ status: 'pending', comment: 'membre' })
  })

  it('deux administrateurs décident en même temps : une seule décision est enregistrée', async () => {
    const { id } = await declare(5, 3)
    const [first, second] = await queued(
      () => rejectHourEntry(admins[0], id, 1, 'premier'),
      () => rejectHourEntry(admins[1], id, 1, 'second'),
    )
    expect((first as PromiseFulfilledResult<AdminHoursEntryItem>).value.status).toBe('rejected')
    expect(second).toMatchObject({ status: 'rejected', reason: { code: 'HOUR_ENTRY_ALREADY_REVIEWED' } })
    expect(await rowOf(id)).toMatchObject({ reviewed_by: admins[0].userId, rejection_reason: 'premier', revision: 2 })
    await waitUntil(() => expect(mockSendReview).toHaveBeenCalledTimes(1))
    expect(mockSendReview).toHaveBeenCalledWith(expect.objectContaining({ reason: 'premier' }))
  })

  it('deux validations groupées croisées : aucun interblocage, chaque heure validée une fois', async () => {
    const refs: Array<{ id: string; revision: number }> = []
    for (let i = 1; i <= 10; i++) refs.push({ id: (await declare(i * 2 + 1, i * 2)).id, revision: 1 })

    const [a, b] = await Promise.all([
      validateHourEntries(admins[0], refs),
      validateHourEntries(admins[1], [...refs].reverse()),
    ])

    expect(a.validated + b.validated).toBe(10)
    expect([...a.failures, ...b.failures].every(({ code }) => code === 'HOUR_ENTRY_ALREADY_REVIEWED')).toBe(true)
  })

  it('déclaration commencée avant la désactivation : la validation générale l’attend et la valide', async () => {
    let disabling: Promise<{ validated: number }> | undefined
    const [declaration] = await queued(
      () => declare(5, 3),
      () => (disabling = setValidationEnabled(false, admins[0].userId)),
    )
    const { id } = (declaration as PromiseFulfilledResult<MyHoursEntryItem>).value
    expect((await disabling!).validated).toBeGreaterThanOrEqual(1)
    expect(await rowOf(id)).toMatchObject({ status: 'validated', reviewed_by: admins[0].userId })
  })

  it('déclaration envoyée pendant la désactivation : elle attend, puis naît validée', async () => {
    const disabling = await pool.connect()
    try {
      await disabling.query('BEGIN')
      await disabling.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCKS.HOUR_ENTRIES_VALIDATION])
      await disabling.query(`UPDATE app_config SET value = 'false' WHERE key = 'hour_entries_validation'`)
      const declaration = declare(5, 3)
      await waitForBlocked(1)
      await disabling.query('COMMIT')
      expect((await declaration).status).toBe('validated')
      expect(await isValidationEnabled()).toBe(false)
    } finally {
      await disabling.query('ROLLBACK')
      disabling.release()
    }
  })
})
