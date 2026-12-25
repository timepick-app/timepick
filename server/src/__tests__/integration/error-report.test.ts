import * as Sentry from '@sentry/node'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { randomBytes } from 'node:crypto'
import { sessionClaims } from '../helpers/auth'
import { FakeMailbox } from '../helpers/fake-mailbox'
import { testServer } from '../helpers/test-server'
import { relayOptions } from '../../config/sentryRelay'
import { query } from '../../db'
import { flushErrorReports, relayError, resetErrorReports } from '../../services/error-report.service'
import { ensureRegistration, probeBlockedRegistration } from '../../services/mailbox-registration.service'

/**
 * Erreurs techniques transmises à l'équipe TimePick selon l'accord, contre une
 * boîte aux lettres simulée en HTTP. Écritures réelles, comme pour les retours.
 */
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'
const EMAIL = 'error-report-suite-'
let box: FakeMailbox
let admin: string

const event = {
  event_id: 'b'.repeat(32),
  exception: { values: [{ type: 'TypeError', value: 'x is undefined' }] },
  user: { id: 'secret' },
}
const envelope = (payload: unknown = event) =>
  ['{"dsn":"https://relais@timepick.invalid/1"}', '{"type":"event"}', JSON.stringify(payload)].join('\n')
const browserError = (body = envelope()) =>
  request(testServer())
    .post('/api/telemetry')
    .set('Content-Type', 'text/plain')
    .set('User-Agent', 'Firefox/140.0')
    .send(body)
const consent = (purpose: 'feedback' | 'errors', granted: boolean) =>
  query(`INSERT INTO sharing_consents (purpose, version, granted) VALUES ($1, 1, $2)`, [purpose, granted])
const sharing = async () =>
  (
    await request(testServer())
      .get('/api/admin/settings/sharing')
      .set('Authorization', `Bearer ${jwt.sign({ ...sessionClaims(), userId: admin, role: 'admin' }, JWT_SECRET)}`)
  ).body.data
const publicConfig = async () => (await request(testServer()).get('/api/public/config')).body.data

const reset = async () => {
  await query('DELETE FROM mailbox_registrations')
  await query('DELETE FROM sharing_consents')
}

beforeAll(async () => {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO users (email, first_name, role) VALUES ($1, 'Camille', 'admin') RETURNING id`,
    [`${EMAIL}${randomBytes(6).toString('hex')}@example.com`],
  )
  admin = rows[0].id
})
beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
  jest.spyOn(console, 'log').mockImplementation(() => undefined)
  await reset()
  resetErrorReports()
  box = new FakeMailbox()
  await box.start()
})
afterEach(async () => {
  await flushErrorReports()
  await box.stop()
  jest.restoreAllMocks()
})
afterAll(async () => {
  await reset()
  await query('DELETE FROM users WHERE email LIKE $1', [`${EMAIL}%`])
})

describe('Erreurs techniques', () => {
  it('sans accord : aucune requête, même inscrite pour les retours', async () => {
    await consent('feedback', true)
    await ensureRegistration()
    await browserError().expect(202)
    await relayError('server', event)
    await flushErrorReports()
    expect(box.errors).toHaveLength(0)
    expect(await publicConfig()).toMatchObject({ sentryDsn: null, errorTracking: 'off' })
  })

  it('accord aux erreurs seul : inscription, navigateur et serveur transmis sans identité, retours intacts', async () => {
    await consent('errors', true)
    await ensureRegistration()
    await browserError().expect(202)
    await flushErrorReports()
    await relayError('server', event)
    expect(box.errors.map(({ body }) => body)).toEqual([
      {
        source: 'browser',
        userAgent: 'Firefox/140.0',
        event: { event_id: event.event_id, exception: event.exception },
      },
      { source: 'server', event: { event_id: event.event_id, exception: event.exception } },
    ])
    expect(await publicConfig()).toMatchObject({
      sentryDsn: 'https://relais@timepick.invalid/1',
      errorTracking: 'timepick',
      feedbackForwarding: 'off',
    })
    expect((await sharing()).choices.map((c: { transmission: string }) => c.transmission)).toEqual(['off', 'active'])
  })

  it('retrait : plus rien ne part, onglet ouvert compris ; copies annoncées pendant 30 jours', async () => {
    await consent('errors', true)
    await ensureRegistration()
    await relayError('server', event)
    box.errors.length = 0
    await consent('errors', false)
    await browserError().expect(202)
    await relayError('server', event)
    await flushErrorReports()
    expect(box.errors).toHaveLength(0)
    expect(await publicConfig()).toMatchObject({ sentryDsn: null, errorTracking: 'off', errorCopies: true })
    await query(`UPDATE mailbox_registrations SET errors_last_sent_at = errors_last_sent_at - interval '31 days'`)
    expect((await publicConfig()).errorCopies).toBe(false)
  })

  it('suivi propre à l’exploitant : rien chez l’équipe TimePick, choix non proposé, aucune inscription', async () => {
    await consent('errors', true)
    process.env.SENTRY_DSN = 'https://k@e.test/1'
    try {
      await ensureRegistration()
      await relayError('server', event)
      expect(box.received).toHaveLength(0)
      expect(await sharing()).toMatchObject({ errorsToOperator: true, choices: [{ purpose: 'feedback' }] })
      // Exploitant qui ne suit que le serveur : rien d'annoncé, puisque rien n'a été transmis.
      expect(await publicConfig()).toMatchObject({ errorTracking: 'off', errorCopies: false })
    } finally {
      delete process.env.SENTRY_DSN
    }
    expect((await sharing()).choices).toHaveLength(2)
  })

  it('plafond atteint ou boîte en panne : erreur abandonnée, envois suspendus', async () => {
    await consent('errors', true)
    await ensureRegistration()
    box.script('POST', { status: 429, code: 'RATE_LIMITED', retryAfter: 600 })
    await relayError('server', event)
    await relayError('server', event)
    expect(box.calls('POST').filter(({ path }) => path === '/v1/errors')).toHaveLength(1)
    resetErrorReports()
    box.script('POST', { status: 503, raw: 'no available server' })
    await relayError('server', event)
    await relayError('server', event)
    expect(box.calls('POST').filter(({ path }) => path === '/v1/errors')).toHaveLength(2)
  })

  it('installation bloquée : état visible, plus d’envoi, reprise à la vérification quotidienne', async () => {
    await consent('errors', true)
    await ensureRegistration()
    const [token] = box.tokens
    box.blocked.add(token)
    await relayError('server', event)
    await relayError('server', event)
    expect(box.calls('POST').filter(({ path }) => path === '/v1/errors')).toHaveLength(1)
    expect((await sharing()).choices[1].transmission).toBe('blocked')
    box.blocked.clear()
    await query(`UPDATE mailbox_registrations SET next_attempt_at = now()`)
    await probeBlockedRegistration()
    await relayError('server', event)
    expect(box.errors).toHaveLength(1)
  })

  it('erreur refusée pour son contenu : les suivantes partent quand même', async () => {
    await consent('errors', true)
    await ensureRegistration()
    box.script('POST', { status: 400, code: 'INVALID_PAYLOAD' })
    await relayError('server', event)
    await relayError('server', event)
    expect(box.errors).toHaveLength(1)
  })

  it('capture du serveur par le SDK : transmise avec l’accord, jamais sans', async () => {
    Sentry.init({ ...relayOptions(), integrations: [] })
    try {
      Sentry.captureException(new Error('sans accord, camille@example.com'))
      await Sentry.flush(2000)
      expect(box.received).toHaveLength(0)
      await consent('errors', true)
      await ensureRegistration()
      Sentry.captureException(new Error('avec accord, camille@example.com'))
      await Sentry.flush(2000)
    } finally {
      await Sentry.close(100)
    }
    expect(box.errors).toHaveLength(1)
    expect(box.errors[0].body).toMatchObject({
      source: 'server',
      event: { exception: { values: [{ type: 'Error', value: 'avec accord, [email]' }] } },
    })
  })

  it('erreur 500 rendue par un contrôleur : même réponse, et erreur transmise avec sa route', async () => {
    await consent('errors', true)
    await ensureRegistration()
    Sentry.init({ ...relayOptions(), integrations: [] })
    try {
      const res = await request(testServer()).get('/api/events/pas-un-uuid')
      expect(res.status).toBe(500)
      expect(res.body).toEqual({ error: expect.any(String) })
      await Sentry.flush(2000)
    } finally {
      await Sentry.close(100)
    }
    expect(box.errors).toHaveLength(1)
    expect(box.errors[0].body).toMatchObject({
      source: 'server',
      event: { transaction: expect.stringMatching(/^GET \/api\/events\/:/), exception: { values: [{ value: expect.stringContaining('uuid') }] } },
    })
  })

  it('boîte lente : l’arrêt d’un processus planté n’attend pas au-delà du délai', async () => {
    await consent('errors', true)
    await ensureRegistration()
    let answer = () => {}
    box.during('POST', () => new Promise<void>((resolve) => (answer = resolve)))
    const sending = relayError('server', event)
    expect(await flushErrorReports(50)).toBe(false)
    while (box.calls('POST').length < 2) await new Promise((resolve) => setTimeout(resolve, 5))
    answer()
    await sending
    expect(await flushErrorReports(50)).toBe(true)
  })

  it('salve : au plus cinq envois en même temps', async () => {
    await consent('errors', true)
    await ensureRegistration()
    await Promise.all(Array.from({ length: 40 }, () => relayError('server', event)))
    expect(box.errors).toHaveLength(5)
  })

  it('enveloppe illisible : 400, rien de transmis', async () => {
    await consent('errors', true)
    await ensureRegistration()
    await browserError('{}\nillisible\nillisible').expect(400)
    await browserError(envelope('texte')).expect(202)
    await browserError(envelope({ ...event, message: 5 })).expect(202)
    await request(testServer()).post('/api/telemetry').expect(202)
    await flushErrorReports()
    expect(box.errors).toHaveLength(0)
  })
})
