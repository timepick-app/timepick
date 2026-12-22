import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import * as emailSendService from '../../services/email-send.service'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

async function createUser(role: 'user' | 'admin' = 'user'): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO users (email, first_name, role) VALUES ($1, 'Camille', $2) RETURNING id`,
    [`feedback-${role}-${suffix()}@example.com`, role],
  )
  return result.rows[0].id
}

const tokenFor = (userId: string, role = 'user') => jwt.sign({ ...sessionClaims(), userId, role }, JWT_SECRET, { expiresIn: '1h' })

/** Même forme que le contexte construit par la fenêtre de signalement (heure locale sans millisecondes). */
const context = (extra: object = {}) => ({
  appVersion: '0.42.1',
  path: '/me/events/1b4e28ba-2fa1-11d2-883f-0016d3cca427',
  eventId: '1b4e28ba-2fa1-11d2-883f-0016d3cca427',
  viewport: { width: 390, height: 844 },
  userAgent: 'Mozilla/5.0 (iPhone)',
  language: 'fr-FR',
  timeZone: 'Europe/Paris',
  clientTime: '2026-12-18T10:00:00+01:00',
  sentryEventId: null,
  recentErrors: [],
  ...extra,
})

const body = (extra: object = {}) => ({ type: 'bug', message: 'Le bouton ne répond pas', context: context(), ...extra })

/**
 * Signalements : `POST /api/me/feedback` (membre et admin), lecture et
 * traitement par l'admin (`/api/admin/feedback`). Chaque test a son propre
 * utilisateur : le limiteur compte par utilisateur, en mémoire, d'un test à l'autre.
 */
describe('Signalements', () => {
  let sendAck: jest.SpyInstance
  let member: string

  const post = (payload: object, userId = member, role = 'user') =>
    request(testServer()).post('/api/me/feedback').set('Authorization', `Bearer ${tokenFor(userId, role)}`).send(payload)

  beforeEach(async () => {
    sendAck = jest.spyOn(emailSendService, 'sendFeedbackAcknowledgementEmail').mockResolvedValue(true)
    await startTestTransaction()
    member = await createUser()
  })

  afterEach(async () => {
    await rollbackTestTransaction()
    sendAck.mockRestore()
  })

  describe('POST /api/me/feedback', () => {
    it('exige une session', async () => {
      const res = await request(testServer()).post('/api/me/feedback').send(body())
      expect(res.status).toBe(401)
    })

    it('enregistre le signalement d’un membre, transfert désactivé, rôle lu dans la session', async () => {
      const res = await post(body({ message: '  ligne 1\r\nligne 2  ' }))

      expect(res.status).toBe(201)
      expect(res.body.data).toEqual({ id: expect.any(String), acknowledgementSent: true, forwarded: false })
      const row = await query('SELECT user_id, type, message, status, forward_status, closed_at, context FROM feedback WHERE id = $1', [
        res.body.data.id,
      ])
      expect(row.rows[0]).toMatchObject({
        user_id: member,
        type: 'bug',
        message: 'ligne 1\nligne 2',
        status: 'new',
        forward_status: 'disabled',
        closed_at: null,
      })
      expect(row.rows[0].context).toMatchObject({ role: 'user', appVersion: '0.42.1' })
    })

    it('accepte un admin, avec son rôle dans le contexte', async () => {
      const admin = await createUser('admin')
      const res = await post(body({ type: 'idea' }), admin, 'admin')
      expect(res.status).toBe(201)
      const row = await query('SELECT context FROM feedback WHERE id = $1', [res.body.data.id])
      expect(row.rows[0].context.role).toBe('admin')
    })

    it('envoie à l’auteur l’accusé de réception avec la copie de son message', async () => {
      await post(body({ type: 'question', message: 'Je ne trouve pas mes heures' }))
      expect(sendAck).toHaveBeenCalledTimes(1)
      expect(sendAck).toHaveBeenCalledWith({
        userEmail: expect.stringMatching(/^feedback-user-/),
        userFirstName: 'Camille',
        typeLabel: "Je n'arrive pas à faire quelque chose",
        message: 'Je ne trouve pas mes heures',
        forwarded: false,
      })
    })

    it.each([
      ['refusé', () => sendAck.mockResolvedValue(false)],
      ['en erreur', () => sendAck.mockRejectedValue(new Error('smtp down'))],
    ])('accusé de réception %s : signalement enregistré quand même, acknowledgementSent false', async (_label, arrange) => {
      arrange()
      const res = await post(body())
      expect(res.status).toBe(201)
      expect(res.body.data.acknowledgementSent).toBe(false)
      const count = await query('SELECT count(*)::int AS n FROM feedback WHERE user_id = $1', [member])
      expect(count.rows[0].n).toBe(1)
    })

    it('retire query string et fragment du chemin et des URL d’API', async () => {
      const res = await post(
        body({
          context: context({
            path: '/login?token=secret#x',
            recentErrors: [
              { kind: 'api', method: 'GET', url: '/admin/users/validate-email?email=a@b.fr', status: 400, code: null, at: '2026-12-18T09:59:00Z' },
            ],
          }),
        }),
      )
      expect(res.status).toBe(201)
      const row = await query('SELECT context FROM feedback WHERE id = $1', [res.body.data.id])
      expect(row.rows[0].context.path).toBe('/login')
      expect(row.rows[0].context.recentErrors[0].url).toBe('/admin/users/validate-email')
      expect(JSON.stringify(row.rows[0].context)).not.toMatch(/secret|a@b\.fr/)
    })

    it('chemin et user agent trop longs : nettoyés et tronqués à 512, jamais refusés', async () => {
      const res = await post(
        body({ context: context({ path: `/me?token=${'x'.repeat(600)}`, userAgent: 'u'.repeat(600) }) }),
      )
      expect(res.status).toBe(201)
      const row = await query('SELECT context FROM feedback WHERE id = $1', [res.body.data.id])
      expect(row.rows[0].context.path).toBe('/me')
      expect(row.rows[0].context.userAgent).toHaveLength(512)
    })

    it('tronque le message d’une erreur récente au lieu de refuser le signalement', async () => {
      const res = await post(
        body({ context: context({ recentErrors: [{ kind: 'react', message: 'x'.repeat(1000), at: '2026-12-18T09:59:00Z' }] }) }),
      )
      expect(res.status).toBe(201)
      const row = await query('SELECT context FROM feedback WHERE id = $1', [res.body.data.id])
      expect(row.rows[0].context.recentErrors[0].message).toHaveLength(300)
    })

    it.each([
      ['message vide', body({ message: '   ' })],
      ['message de 5001 caractères', body({ message: 'x'.repeat(5001) })],
      ['caractère de contrôle', body({ message: 'a\u0007b' })],
      ['type inconnu', body({ type: 'praise' })],
      ['auteur dans le corps', body({ userId: '1b4e28ba-2fa1-11d2-883f-0016d3cca427' })],
      ['clé de contexte inconnue', body({ context: context({ email: 'a@b.fr' }) })],
      ['rôle dans le contexte', body({ context: context({ role: 'admin' }) })],
      ['onze erreurs récentes', body({ context: context({ recentErrors: Array(11).fill({ kind: 'window', message: 'x', at: '2026-12-18T09:59:00Z' }) }) })],
      ['contexte absent', { type: 'bug', message: 'x' }],
    ])('refuse : %s (400 VALIDATION_ERROR, rien écrit)', async (_label, payload) => {
      const res = await post(payload)
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
      const count = await query('SELECT count(*)::int AS n FROM feedback WHERE user_id = $1', [member])
      expect(count.rows[0].n).toBe(0)
      expect(sendAck).not.toHaveBeenCalled()
    })

    it('accepte un message de 5000 caractères exactement', async () => {
      const res = await post(body({ message: 'x'.repeat(5000) }))
      expect(res.status).toBe(201)
    })

    it('quota : 20 signalements sur 24 h glissantes ⇒ 429 FEEDBACK_QUOTA_EXCEEDED ; un plus ancien ne compte pas', async () => {
      await query(
        `INSERT INTO feedback (user_id, type, message, created_at)
         SELECT $1, 'bug', 'ancien', now() - interval '25 hours'`,
        [member],
      )
      await query(
        `INSERT INTO feedback (user_id, type, message, created_at)
         SELECT $1, 'bug', 'récent', now() - interval '23 hours' FROM generate_series(1, 19)`,
        [member],
      )
      const twentieth = await post(body())
      expect(twentieth.status).toBe(201)

      const refused = await post(body())
      expect(refused.status).toBe(429)
      expect(refused.body.error.code).toBe('FEEDBACK_QUOTA_EXCEEDED')
      expect(refused.body.error.message).toContain("Votre message est toujours à l'écran")
      expect(sendAck).toHaveBeenCalledTimes(1)
    })

    it('limiteur : la 6e requête en 15 minutes ⇒ 429 RATE_LIMITED', async () => {
      const statuses: number[] = []
      for (let i = 0; i < 6; i++) statuses.push((await post(body())).status)
      expect(statuses).toEqual([201, 201, 201, 201, 201, 429])
    })
  })

  describe('/api/admin/feedback', () => {
    let admin: string
    let feedbackId: string

    const asAdmin = (method: 'get' | 'patch', path: string) =>
      request(testServer())[method](path).set('Authorization', `Bearer ${tokenFor(admin, 'admin')}`)

    beforeEach(async () => {
      admin = await createUser('admin')
      const res = await post(body({ message: 'y'.repeat(300) }))
      feedbackId = res.body.data.id
    })

    it('refuse un membre (403)', async () => {
      const res = await request(testServer()).get('/api/admin/feedback').set('Authorization', `Bearer ${tokenFor(member)}`)
      expect(res.status).toBe(403)
    })

    it('liste avec un extrait de 200 caractères et le nom de l’auteur', async () => {
      const res = await asAdmin('get', '/api/admin/feedback')
      expect(res.status).toBe(200)
      const item = res.body.data.find((f: { id: string }) => f.id === feedbackId)
      // Champs lus par la page Retours de l'admin (contrat `FeedbackListItem`).
      expect(item).toMatchObject({
        type: 'bug',
        status: 'new',
        authorFirstName: 'Camille',
        authorLastName: null,
        createdAt: expect.any(String),
      })
      expect(item.excerpt).toHaveLength(200)
      expect(item).not.toHaveProperty('message')
    })

    it('liste du plus récent au plus ancien', async () => {
      const older = await query<{ id: string }>(
        `INSERT INTO feedback (user_id, type, message, created_at) VALUES ($1, 'idea', 'ancien', now() - interval '1 hour') RETURNING id`,
        [member],
      )
      const res = await asAdmin('get', '/api/admin/feedback')
      const ids = res.body.data.map((f: { id: string }) => f.id)
      expect(ids.indexOf(feedbackId)).toBeLessThan(ids.indexOf(older.rows[0].id))
    })

    it('détail : message complet, contexte, auteur', async () => {
      const res = await asAdmin('get', `/api/admin/feedback/${feedbackId}`)
      expect(res.status).toBe(200)
      expect(res.body.data).toMatchObject({
        id: feedbackId,
        message: 'y'.repeat(300),
        forwardStatus: 'disabled',
        githubIssueNumber: null,
        context: { path: expect.any(String), role: 'user' },
        closedAt: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        // Champs lus par le panneau de l'admin (contrat `FeedbackDetail`), dont l'adresse de « Répondre par e-mail ».
        author: { id: member, email: expect.stringContaining('@'), firstName: 'Camille', lastName: null },
      })
    })

    it.each(['1b4e28ba-2fa1-11d2-883f-0016d3cca427', 'pas-un-uuid'])('identifiant %s : 404 FEEDBACK_NOT_FOUND', async (id) => {
      const get = await asAdmin('get', `/api/admin/feedback/${id}`)
      const patch = await asAdmin('patch', `/api/admin/feedback/${id}`).send({ status: 'closed' })
      expect([get.status, patch.status]).toEqual([404, 404])
      expect(get.body.error.code).toBe('FEEDBACK_NOT_FOUND')
    })

    it('statut : closed pose closed_at, le conserve si déjà traité, réouvrir l’efface', async () => {
      const closed = await asAdmin('patch', `/api/admin/feedback/${feedbackId}`).send({ status: 'closed' })
      expect(closed.status).toBe(200)
      expect(closed.body.data.status).toBe('closed')
      const closedAt = closed.body.data.closedAt
      expect(closedAt).not.toBeNull()

      const again = await asAdmin('patch', `/api/admin/feedback/${feedbackId}`).send({ status: 'closed' })
      expect(again.body.data.closedAt).toBe(closedAt)

      const reopened = await asAdmin('patch', `/api/admin/feedback/${feedbackId}`).send({ status: 'in_progress' })
      expect(reopened.body.data).toMatchObject({ status: 'in_progress', closedAt: null })
    })

    it('statut inconnu : 400 VALIDATION_ERROR', async () => {
      const res = await asAdmin('patch', `/api/admin/feedback/${feedbackId}`).send({ status: 'done' })
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
    })

    // En base, pas par `DELETE /api/admin/users/:id` : ce contrôleur ouvre sa
    // propre transaction (BEGIN/COMMIT manuels), incompatible avec la
    // transaction rollbackée du test. La cascade est la seule garantie.
    it('suppression de l’auteur ⇒ ses signalements sont supprimés', async () => {
      await query('DELETE FROM users WHERE id = $1', [member])
      const count = await query('SELECT count(*)::int AS n FROM feedback WHERE id = $1', [feedbackId])
      expect(count.rows[0].n).toBe(0)
    })
  })
})
