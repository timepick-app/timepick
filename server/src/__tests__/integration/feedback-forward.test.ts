import request from 'supertest'
import jwt from 'jsonwebtoken'
import { randomBytes } from 'node:crypto'
import { sessionClaims } from '../helpers/auth'
import { FakeMailbox } from '../helpers/fake-mailbox'
import { testServer } from '../helpers/test-server'
import { SHARING_VERSIONS } from '@timepick/shared'
import { query } from '../../db'
import * as emailSendService from '../../services/email-send.service'
import { forwardFeedback, sweepMailbox } from '../../services/feedback-forward.service'
import { ensureRegistration } from '../../services/mailbox-registration.service'

/**
 * Accord de l'administrateur et transmission des retours, contre une boîte aux
 * lettres simulée en HTTP. Écritures réelles (pas de transaction de test) : les
 * cas de concurrence exigent plusieurs connexions.
 */
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'
const EMAIL = 'forward-suite-'
let box: FakeMailbox
let member: string
let admin: string
let sendAck: jest.SpyInstance

const context = {
  appVersion: '0.45.0',
  path: '/me',
  viewport: { width: 390, height: 844 },
  userAgent: 'Mozilla/5.0',
  language: 'fr-FR',
  timeZone: 'Europe/Paris',
  clientTime: '2026-12-23T10:00:00+01:00',
  recentErrors: [],
}

async function createUser(role: 'user' | 'admin' = 'user'): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name, role) VALUES ($1, 'Camille', 'Durand', $2) RETURNING id`,
    [`${EMAIL}${role}-${randomBytes(6).toString('hex')}@example.com`, role],
  )
  return rows[0].id
}
const as = (userId: string, role: string) => ({
  Authorization: `Bearer ${jwt.sign({ ...sessionClaims(), userId, role }, JWT_SECRET, { expiresIn: '1h' })}`,
})
const putSharing = (body: object, userId = admin) =>
  request(testServer()).put('/api/admin/settings/sharing').set(as(userId, 'admin')).send(body)
const answer = (granted: boolean, origin = 'settings', version = SHARING_VERSIONS.feedback) => ({ origin, answers: { feedback: { granted, version } } })
const getSharing = async () =>
  (await request(testServer()).get('/api/admin/settings/sharing').set(as(admin, 'admin'))).body.data
const feedbackTransmission = async () => (await getSharing()).choices[0].transmission
const publicForwarding = async () =>
  (await request(testServer()).get('/api/public/config')).body.data.feedbackForwarding
const post = (type = 'bug', extra: object = { forwardingAnnounced: true }) =>
  request(testServer()).post('/api/me/feedback').set(as(member, 'user')).send({ type, message: 'Le bouton ne répond pas', context, ...extra })
const retry = (id: string) => request(testServer()).post(`/api/admin/feedback/${id}/forward`).set(as(admin, 'admin'))

/** Accord en base, sans le balayage lancé par l'API. */
const consent = (granted: boolean) =>
  query(`INSERT INTO sharing_consents (purpose, version, granted, answered_by) VALUES ('feedback', $3, $1, $2)`, [granted, admin, SHARING_VERSIONS.feedback])

async function enable(): Promise<{ label: string; token: string }> {
  await consent(true)
  await ensureRegistration()
  const { rows } = await query<{ label: string }>('SELECT label FROM mailbox_registrations ORDER BY id DESC LIMIT 1')
  return { label: rows[0].label, token: `token-${rows[0].label}` }
}
async function pendingFeedback(columns: Record<string, string> = {}): Promise<string> {
  const all = { forward_status: `'pending'`, forward_next_at: 'now()', forward_until: `now() + interval '7 days'`, ...columns }
  const { rows } = await query<{ id: string }>(
    `INSERT INTO feedback (user_id, type, message, context, ${Object.keys(all).join(', ')})
     VALUES ($1, 'bug', 'Le bouton ne répond pas', $2, ${Object.values(all).join(', ')}) RETURNING id`,
    [member, { ...context, role: 'user' }],
  )
  return rows[0].id
}
interface Row {
  forward_status: string
  forward_label: string | null
  forward_attempts: number
  forward_number: number | null
  forward_error: string | null
  wait: number | null
}
const rowOf = async (id: string) =>
  (
    await query<Row>(
      `SELECT forward_status, forward_label, forward_attempts, forward_number, forward_error,
              round(extract(epoch FROM forward_next_at - now()) / 60)::int AS wait
         FROM feedback WHERE id = $1`,
      [id],
    )
  ).rows[0]
const erasures = async () =>
  (
    await query<{ feedback_id: string; label: string; blocked_reason: string | null; attempts: number; wait: number }>(
      `SELECT feedback_id, label, blocked_reason, attempts,
              round(extract(epoch FROM next_attempt_at - now()) / 60)::int AS wait
         FROM feedback_erasures ORDER BY created_at, label`,
    )
  ).rows
const registrations = async () =>
  (
    await query<{ label: string | null; last_refusal: string | null; attempts: number; wait: number }>(
      `SELECT label, last_refusal, attempts, round(extract(epoch FROM next_attempt_at - now()) / 60)::int AS wait
         FROM mailbox_registrations ORDER BY id`,
    )
  ).rows
/** Avance l'horloge : recule les échéances écrites en base. */
const elapse = (interval: string) =>
  Promise.all([
    query(`UPDATE feedback SET forward_next_at = forward_next_at - $1::interval, forward_until = forward_until - $1::interval,
                  forward_claimed_at = forward_claimed_at - $1::interval`, [interval]),
    query(`UPDATE feedback_erasures SET next_attempt_at = next_attempt_at - $1::interval`, [interval]),
    query(`UPDATE mailbox_registrations SET next_attempt_at = next_attempt_at - $1::interval,
                  registered_at = registered_at - $1::interval, unreadable_since = unreadable_since - $1::interval,
                  sends_paused_until = sends_paused_until - $1::interval`, [interval]),
  ])
async function eventually(check: () => Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('état attendu jamais atteint')
}
async function withKey<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = process.env.ENCRYPTION_KEY
  process.env.ENCRYPTION_KEY = key
  try {
    return await run()
  } finally {
    process.env.ENCRYPTION_KEY = previous
  }
}

const reset = async () => {
  await query('DELETE FROM users WHERE email LIKE $1', [`${EMAIL}%`])
  await query('DELETE FROM feedback_erasures')
  await query('DELETE FROM mailbox_registrations')
  await query('DELETE FROM sharing_consents')
}

beforeEach(async () => {
  await reset()
  box = new FakeMailbox()
  await box.start()
  sendAck = jest.spyOn(emailSendService, 'sendFeedbackAcknowledgementEmail').mockResolvedValue(true)
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'log').mockImplementation(() => {})
  member = await createUser()
  admin = await createUser('admin')
})
afterEach(async () => {
  await box.stop()
  await reset()
  jest.restoreAllMocks()
})

describe("Accord de l'administrateur", () => {
  it('aucune réponse : rien de transmis, choix présenté dans sa version courante', async () => {
    expect(await getSharing()).toEqual({
      choices: [
        { purpose: 'feedback', currentVersion: SHARING_VERSIONS.feedback, answer: null, transmission: 'off' },
        { purpose: 'errors', currentVersion: SHARING_VERSIONS.errors, answer: null, transmission: 'off' },
      ],
      errorsToOperator: false,
      unerasableFeedbackIds: [],
    })
    expect(await publicForwarding()).toBe('off')
  })

  it('réservé à l’administrateur', async () => {
    const res = await request(testServer()).put('/api/admin/settings/sharing').set(as(member, 'user')).send(answer(true))
    expect(res.status).toBe(403)
  })

  it('accord : auteur et date enregistrés, inscription lancée sans attendre', async () => {
    const res = await putSharing(answer(true, 'screen'))
    expect(res.status).toBe(200)
    expect(res.body.data.choices[0].answer).toMatchObject({
      granted: true,
      version: SHARING_VERSIONS.feedback,
      answeredAt: expect.any(String),
      answeredBy: { firstName: 'Camille', lastName: 'Durand' },
    })
    expect(await publicForwarding()).toBe('active')
    await eventually(async () => await feedbackTransmission() === 'active')
    expect(box.calls('POST')).toHaveLength(1)
  })

  it('refus : enregistré, aucune inscription', async () => {
    expect((await putSharing(answer(false, 'screen'))).body.data.choices[0].transmission).toBe('off')
    await sweepMailbox()
    expect(box.received).toHaveLength(0)
  })

  it('auteur supprimé : la réponse reste, sans son nom', async () => {
    await putSharing(answer(false))
    const other = await createUser('admin')
    await query('DELETE FROM users WHERE id = $1', [admin])
    admin = other
    expect((await getSharing()).choices[0].answer).toMatchObject({ granted: false, answeredBy: null })
  })

  it('texte qui a changé : 409, rien d’enregistré', async () => {
    const res = await putSharing(answer(true, 'screen', SHARING_VERSIONS.feedback + 1))
    expect([res.status, res.body.error.code]).toEqual([409, 'SHARING_VERSION_OUTDATED'])
    expect((await getSharing()).choices[0].answer).toBeNull()
  })

  it('deux administrateurs en même temps : une seule réponse, 409 pour l’autre', async () => {
    const other = await createUser('admin')
    const results = await Promise.all([putSharing(answer(false, 'screen')), putSharing(answer(false, 'screen'), other)])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('SHARING_ALREADY_ANSWERED')
    expect((await query('SELECT 1 FROM sharing_consents')).rows).toHaveLength(1)
  })

  it('les Paramètres remplacent la réponse, en ajoutant au journal', async () => {
    await putSharing(answer(false, 'screen'))
    expect((await putSharing(answer(true))).status).toBe(200)
    expect((await query('SELECT granted FROM sharing_consents ORDER BY id')).rows.map((r) => r.granted)).toEqual([false, true])
  })

  it('réponse à une version antérieure : l’ancien périmètre continue, l’écran peut répondre à la nouvelle', async () => {
    await enable()
    const current = SHARING_VERSIONS.feedback
    await query('UPDATE sharing_consents SET version = $1', [current - 1])
    expect(await publicForwarding()).toBe('active')
    expect((await putSharing(answer(true, 'screen', current - 1))).body.error.code).toBe('SHARING_VERSION_OUTDATED')
    expect((await putSharing(answer(true, 'screen'))).status).toBe(200)
  })

  it.each([
    ['aucun choix', { origin: 'screen', answers: {} }],
    ['choix inconnu', { origin: 'screen', answers: { inconnu: { granted: true, version: 1 } } }],
    ['origine absente', { answers: { feedback: { granted: true, version: SHARING_VERSIONS.feedback } } }],
  ])('%s : 400', async (_label, body) => {
    expect((await putSharing(body)).status).toBe(400)
  })
})

describe('Inscription', () => {
  it('deux passages simultanés : une seule inscription', async () => {
    await consent(true)
    await Promise.all([ensureRegistration(), ensureRegistration(), ensureRegistration()])
    expect(box.calls('POST')).toHaveLength(1)
    expect(await registrations()).toHaveLength(1)
  })

  it('le laissez-passer est chiffré en base', async () => {
    const { token } = await enable()
    const { rows } = await query('SELECT token_encrypted FROM mailbox_registrations')
    expect(rows[0].token_encrypted).not.toContain(token)
  })

  it('boîte injoignable : 1, 5, 25, 125 minutes puis 6 heures ; les retours attendent sans consommer d’essai', async () => {
    await consent(true)
    const id = await pendingFeedback()
    const waits: number[] = []
    for (let i = 0; i < 5; i++) {
      box.script('POST', { status: 503, raw: 'no available server' })
      await sweepMailbox()
      const [pending] = await registrations()
      waits.push(pending.wait)
      await query('UPDATE mailbox_registrations SET next_attempt_at = now()')
    }
    expect(waits).toEqual([1, 5, 25, 125, 360])
    expect(await publicForwarding()).toBe('active')
    expect(await feedbackTransmission()).toBe('registering')
    await sweepMailbox()
    expect(await rowOf(id)).toMatchObject({ forward_status: 'sent', forward_attempts: 0 })
  })

  it('inscriptions arrêtées : état visible, plus rien d’annoncé, nouvel essai le lendemain', async () => {
    box.registrationsOpen = false
    await consent(true)
    await sweepMailbox()
    expect((await registrations())[0]).toMatchObject({ last_refusal: 'REGISTRATION_CLOSED', wait: 1440 })
    expect(await feedbackTransmission()).toBe('closed')
    expect(await publicForwarding()).toBe('off')
    box.registrationsOpen = true
    await sweepMailbox()
    expect(box.calls('POST')).toHaveLength(1)
    await elapse('24 hours')
    await sweepMailbox()
    expect(await feedbackTransmission()).toBe('active')
  })

  it('inscriptions arrêtées puis boîte injoignable : l’état affiché suit le dernier refus', async () => {
    box.registrationsOpen = false
    await consent(true)
    await sweepMailbox()
    await elapse('24 hours')
    box.script('POST', { status: 503, raw: '' })
    await sweepMailbox()
    expect((await registrations())[0]).toMatchObject({ last_refusal: null, wait: 1 })
    expect(await feedbackTransmission()).toBe('registering')
  })

  it('trop d’inscriptions : attente demandée, sans consommer d’essai', async () => {
    await consent(true)
    box.script('POST', { status: 429, code: 'RATE_LIMITED', retryAfter: 1800 })
    await ensureRegistration()
    expect((await registrations())[0]).toMatchObject({ attempts: 0, wait: 30 })
  })

  it('chiffrement inutilisable : aucun appel, donc aucune inscription orpheline', async () => {
    await consent(true)
    await withKey('invalide', ensureRegistration)
    expect(box.received).toHaveLength(0)
  })

  it('clé changée puis rétablie : rien avant 24 h, l’ancienne inscription ressert', async () => {
    const { label } = await enable()
    await elapse('48 hours')
    await withKey('ab'.repeat(32), async () => {
      await sweepMailbox()
      expect(await feedbackTransmission()).toBe('registering')
    })
    await sweepMailbox()
    expect(box.calls('POST')).toHaveLength(1)
    const id = await pendingFeedback()
    await sweepMailbox()
    expect(await rowOf(id)).toMatchObject({ forward_status: 'sent', forward_label: label })
  })

  it('clé perdue : nouvelle inscription après 24 h, copies d’avant signalées ; clé revenue : copies effacées', async () => {
    const old = await enable()
    const id = await pendingFeedback()
    await sweepMailbox()
    await query('DELETE FROM feedback WHERE id = $1', [id])
    await elapse('48 hours')
    await withKey('ab'.repeat(32), async () => {
      await sweepMailbox()
      expect((await getSharing()).unerasableFeedbackIds).toEqual([])
      await elapse('25 hours')
      await sweepMailbox()
      expect(box.calls('POST')).toHaveLength(2)
      expect((await getSharing()).unerasableFeedbackIds).toEqual([id])
      expect(box.calls('DELETE')).toHaveLength(0)
    })
    await sweepMailbox()
    expect(box.erased).toContain(`${old.token}/${id}`)
    expect(await erasures()).toEqual([])
  })
})

describe("Envoi d'un retour", () => {
  it('bug : 201 forwarded, envoyé sans identité, numéro enregistré, accusé qui le dit', async () => {
    const { label, token } = await enable()
    const res = await post()
    expect(res.body.data).toMatchObject({ forwarded: true })
    expect(sendAck).toHaveBeenCalledWith(expect.objectContaining({ forwarded: true }))
    const { id } = res.body.data
    await eventually(async () => (await rowOf(id)).forward_status === 'sent')
    expect(await rowOf(id)).toMatchObject({ forward_label: label, forward_number: box.tickets.get(`${token}/${id}`) })
    const [sent] = box.calls('PUT')
    expect(sent.path).toBe(`/v1/feedback/${id}`)
    expect(JSON.stringify(sent.body)).not.toMatch(new RegExp(`Camille|Durand|@example|${member}`))
  })

  it.each([
    ['question', 'question', { forwardingAnnounced: true }],
    ['transmission non annoncée', 'bug', { forwardingAnnounced: false }],
    ['annonce absente', 'bug', {}],
  ])('%s : reste dans l’organisation', async (_label, type, extra) => {
    await enable()
    const res = await post(type, extra)
    expect(res.body.data.forwarded).toBe(false)
    expect((await rowOf(res.body.data.id)).forward_status).toBe('disabled')
    expect(box.calls('PUT')).toHaveLength(0)
  })

  it('annoncé mais accord retiré entre-temps : reste dans l’organisation', async () => {
    await enable()
    await consent(false)
    const res = await post()
    expect(res.body.data.forwarded).toBe(false)
  })

  it('sans adresse de boîte : transmission off, retour disabled', async () => {
    await enable()
    const url = process.env.MAILBOX_URL
    delete process.env.MAILBOX_URL
    expect(await publicForwarding()).toBe('off')
    expect(await feedbackTransmission()).toBe('off')
    expect((await post()).body.data.forwarded).toBe(false)
    process.env.MAILBOX_URL = url
  })

  it.each([
    ['injoignable (503 du proxy)', { status: 503, raw: 'no available server' }, 1],
    ['404 sans code', { status: 404, raw: '<html>' }, 1],
    ['401 sans code', { status: 401, raw: '' }, 1],
    ['200 d’un autre service', { status: 200, raw: '<html>' }, 1],
    ['code inconnu', { status: 400, code: 'NOUVEAU' }, 1],
    ['service indisponible', { status: 503, code: 'UPSTREAM_UNAVAILABLE' }, 1],
    ['erreur interne', { status: 500, code: 'INTERNAL_ERROR' }, 1],
  ])('%s : essai consommé, reprise après 1 minute', async (_label, response, wait) => {
    await enable()
    const id = await pendingFeedback()
    box.script('PUT', response)
    await sweepMailbox()
    expect(await rowOf(id)).toMatchObject({ forward_status: 'pending', forward_attempts: 1, wait })
    await elapse('1 minute')
    await sweepMailbox()
    expect((await rowOf(id)).forward_status).toBe('sent')
  })

  it.each([
    ['INVALID_PAYLOAD', 400],
    ['PAYLOAD_TOO_LARGE', 413],
    ['ERASED', 410],
    ['NOT_FOUND', 404],
    ['UNSUPPORTED_VERSION', 404],
  ])('%s : échec définitif, journalisé', async (code, status) => {
    await enable()
    const id = await pendingFeedback()
    box.script('PUT', { status, code })
    await sweepMailbox()
    expect(await rowOf(id)).toMatchObject({ forward_status: 'failed', forward_error: `${status} ${code}` })
    await elapse('1 day')
    await sweepMailbox()
    expect(box.calls('PUT')).toHaveLength(1)
  })

  it('IN_PROGRESS : attente demandée, sans consommer d’essai', async () => {
    await enable()
    const id = await pendingFeedback()
    box.script('PUT', { status: 409, code: 'IN_PROGRESS', retryAfter: 120 })
    await sweepMailbox()
    expect(await rowOf(id)).toMatchObject({ forward_status: 'pending', forward_attempts: 0, wait: 2 })
  })

  it('RATE_LIMITED : suspend aussi les autres envois jusque-là ; « Réessayer » le dit', async () => {
    await enable()
    const first = await pendingFeedback()
    const second = await pendingFeedback()
    box.script('PUT', { status: 429, code: 'RATE_LIMITED', retryAfter: 1200 })
    await sweepMailbox()
    await sweepMailbox()
    expect(box.calls('PUT')).toHaveLength(1)
    expect(await rowOf(first)).toMatchObject({ forward_attempts: 0 })
    const res = await retry(second)
    expect([res.status, res.body.error.code]).toEqual([429, 'FEEDBACK_FORWARD_RATE_LIMITED'])
    await elapse('20 minutes')
    await sweepMailbox()
    expect((await rowOf(first)).forward_status).toBe('sent')
    expect((await rowOf(second)).forward_status).toBe('sent')
  })

  it('le balayage s’arrête au premier « injoignable »', async () => {
    await enable()
    await pendingFeedback()
    await pendingFeedback()
    box.script('PUT', { status: 502, raw: '' }, { status: 502, raw: '' })
    await sweepMailbox()
    expect(box.calls('PUT')).toHaveLength(1)
  })

  it('installation bloquée : état visible, sonde quotidienne sans contenu, reprise au déblocage sans nouveau retour', async () => {
    const { token } = await enable()
    const id = await pendingFeedback()
    box.blocked.add(token)
    await sweepMailbox()
    expect(await feedbackTransmission()).toBe('blocked')
    expect(await publicForwarding()).toBe('off')
    expect(await rowOf(id)).toMatchObject({ forward_status: 'pending', forward_attempts: 0, forward_label: null })
    await sweepMailbox()
    expect(box.calls('PUT')).toHaveLength(1)
    await elapse('24 hours')
    await sweepMailbox()
    expect(box.calls('PUT')).toHaveLength(2)
    expect(box.calls('PUT')[1].body).toBeUndefined()
    box.blocked.delete(token)
    await elapse('24 hours')
    await sweepMailbox()
    expect(await feedbackTransmission()).toBe('active')
    expect((await rowOf(id)).forward_status).toBe('sent')
  })

  it('sonde d’une installation bloquée : boîte injoignable, vérification refaite dans l’heure', async () => {
    const { token } = await enable()
    await pendingFeedback()
    box.blocked.add(token)
    await sweepMailbox()
    await elapse('24 hours')
    box.script('PUT', { status: 503, raw: '' })
    await sweepMailbox()
    expect((await registrations())[0]).toMatchObject({ last_refusal: 'INSTALLATION_BLOCKED', wait: 60 })
    expect(await feedbackTransmission()).toBe('blocked')
  })

  it('sonde d’une installation bloquée : laissez-passer devenu inconnu, nouvelle inscription', async () => {
    const { token } = await enable()
    const id = await pendingFeedback()
    box.blocked.add(token)
    await sweepMailbox()
    box.tokens.delete(token)
    await elapse('25 hours')
    await sweepMailbox()
    expect((await registrations())[0].last_refusal).toBe('UNKNOWN_TOKEN')
    await sweepMailbox()
    expect(box.calls('POST')).toHaveLength(2)
    expect(await feedbackTransmission()).toBe('active')
    expect((await rowOf(id)).forward_status).toBe('sent')
  })

  it('laissez-passer inconnu : nouvelle inscription, au plus une par 24 h ; aucune fausse copie signalée', async () => {
    const old = await enable()
    const id = await pendingFeedback()
    box.tokens.delete(old.token)
    await sweepMailbox()
    await sweepMailbox()
    expect(box.calls('POST')).toHaveLength(1)
    await elapse('24 hours')
    await sweepMailbox()
    expect(box.calls('POST')).toHaveLength(2)
    expect(await rowOf(id)).toMatchObject({ forward_status: 'sent' })
    expect((await rowOf(id)).forward_label).not.toBe(old.label)
    expect(await erasures()).toEqual([])
  })

  it('étiquette changée après une réponse perdue : effacement demandé sous l’ancienne, signalé si impossible', async () => {
    const old = await enable()
    const id = await pendingFeedback()
    box.script('PUT', 'drop')
    await sweepMailbox()
    expect((await rowOf(id)).forward_label).toBe(old.label)
    box.tokens.delete(old.token)
    await elapse('24 hours')
    await sweepMailbox()
    await sweepMailbox()
    await sweepMailbox()
    expect((await rowOf(id)).forward_status).toBe('sent')
    expect((await getSharing()).unerasableFeedbackIds).toEqual([id])
    expect(box.erased.size).toBe(0)
  })

  it('deux balayages simultanés : un seul envoi', async () => {
    await enable()
    await pendingFeedback()
    await Promise.all([sweepMailbox(), sweepMailbox(), sweepMailbox()])
    expect(box.calls('PUT')).toHaveLength(1)
  })

  it('envoi interrompu : repris après 10 minutes', async () => {
    await enable()
    const id = await pendingFeedback({ forward_status: `'sending'`, forward_claimed_at: `now() - interval '9 minutes'` })
    await sweepMailbox()
    expect((await rowOf(id)).forward_status).toBe('sending')
    await elapse('2 minutes')
    await sweepMailbox()
    expect((await rowOf(id)).forward_status).toBe('sent')
  })

  it('abandon à 7 jours même sans inscription, puis « Réessayer » rouvre 7 jours', async () => {
    await consent(true)
    const id = await pendingFeedback({ forward_until: 'now()', forward_attempts: '9' })
    box.script('POST', { status: 503, raw: '' })
    await sweepMailbox()
    expect((await rowOf(id)).forward_status).toBe('failed')
    await query('UPDATE mailbox_registrations SET next_attempt_at = now()')
    await ensureRegistration()
    box.script('PUT', { status: 503, raw: '' })
    const pending = await retry(id)
    expect([pending.status, pending.body.data.forwardStatus]).toEqual([200, 'pending'])
    expect(await rowOf(id)).toMatchObject({ forward_attempts: 1, wait: 1 })
    expect((await retry(id)).body.data).toMatchObject({ forwardStatus: 'sent', forwardNumber: expect.any(Number) })
  })

  it.each([
    ['déjà transmis', `'sent'`, true],
    ['resté dans l’organisation', `'disabled'`, true],
    ['transmission arrêtée', `'failed'`, false],
  ])('« Réessayer », %s : 409', async (_label, status, enabled) => {
    if (enabled) await enable()
    const res = await retry(await pendingFeedback({ forward_status: status }))
    expect([res.status, res.body.error.code]).toEqual([409, 'FEEDBACK_FORWARD_NOT_ALLOWED'])
    expect(box.calls('PUT')).toHaveLength(0)
  })
})

describe("Retrait de l'accord", () => {
  it('en attente et en échec : disabled, effacement demandé si un envoi a été tenté, rien après un nouvel accord', async () => {
    const { label, token } = await enable()
    const never = await pendingFeedback()
    const lost = await pendingFeedback()
    const failed = await pendingFeedback({ forward_status: `'failed'` })
    box.script('PUT', 'drop')
    await forwardFeedback(lost)
    await putSharing(answer(false))
    for (const id of [never, lost, failed]) expect((await rowOf(id)).forward_status).toBe('disabled')
    expect(await erasures()).toMatchObject([{ feedback_id: lost, label }])
    // Les demandes d'effacement continuent après le retrait.
    await sweepMailbox()
    expect(box.erased).toContain(`${token}/${lost}`)
    expect(await erasures()).toEqual([])

    const puts = box.calls('PUT').length
    await consent(true)
    await sweepMailbox()
    expect(box.calls('PUT')).toHaveLength(puts)
    expect(await publicForwarding()).toBe('active')
  })

  it('pendant un envoi qui réussit : il se termine, la transmission est annoncée arrêtée', async () => {
    await enable()
    const id = await pendingFeedback()
    box.during('PUT', async () => void (await putSharing(answer(false))))
    await sweepMailbox()
    expect((await rowOf(id)).forward_status).toBe('sent')
    expect(await publicForwarding()).toBe('stopped')
    // L'équipe TimePick n'a plus aucune copie au bout de 12 mois.
    await query('ALTER TABLE feedback DISABLE TRIGGER update_feedback_updated_at')
    await query(`UPDATE feedback SET updated_at = now() - interval '12 months 1 day'`)
    await query('ALTER TABLE feedback ENABLE TRIGGER update_feedback_updated_at')
    expect(await publicForwarding()).toBe('off')
  })

  it('pendant un envoi qui échoue : disabled et effacement demandé', async () => {
    const { label } = await enable()
    const id = await pendingFeedback()
    box.during('PUT', async () => void (await putSharing(answer(false))))
    box.script('PUT', { status: 503, code: 'UPSTREAM_UNAVAILABLE' })
    await sweepMailbox()
    expect((await rowOf(id)).forward_status).toBe('disabled')
    expect(await erasures()).toMatchObject([{ feedback_id: id, label }])
  })
})

describe('Compte supprimé ⇒ copie effacée', () => {
  it.each([
    ['seul', () => request(testServer()).delete(`/api/admin/users/${member}`).set(as(admin, 'admin'))],
    ['en lot', () => request(testServer()).post('/api/admin/users/bulk-delete').set(as(admin, 'admin')).send({ ids: [member] })],
  ])('%s : demande inscrite avec la suppression, puis copie effacée', async (_label, remove) => {
    const { token } = await enable()
    const id = await pendingFeedback()
    const kept = await pendingFeedback({ forward_status: `'disabled'` })
    await sweepMailbox()
    expect((await remove()).status).toBeLessThan(300)
    expect((await erasures()).map((e) => e.feedback_id)).toEqual([id])
    expect(kept).not.toBe(id)
    await sweepMailbox()
    expect(box.erased).toContain(`${token}/${id}`)
    expect(box.tickets.size).toBe(0)
    expect(await erasures()).toEqual([])
  })

  it('pendant un envoi : la copie créée ensuite est effacée', async () => {
    const { token } = await enable()
    const id = await pendingFeedback()
    box.during('PUT', async () => void (await query('DELETE FROM users WHERE id = $1', [member])))
    await sweepMailbox()
    expect(box.tickets.has(`${token}/${id}`)).toBe(true)
    await sweepMailbox()
    expect(box.tickets.size).toBe(0)
  })

  it('demande déjà inscrite : la suppression du compte passe', async () => {
    const { label } = await enable()
    const id = await pendingFeedback()
    await sweepMailbox()
    await query('INSERT INTO feedback_erasures (feedback_id, label) VALUES ($1, $2)', [id, label])
    await query('DELETE FROM users WHERE id = $1', [member])
    expect(await erasures()).toHaveLength(1)
  })

  it('boîte injoignable : délais croissants puis une fois par jour, sans limite', async () => {
    const { label } = await enable()
    await query(`INSERT INTO feedback_erasures (feedback_id, label) VALUES (uuid_generate_v4(), $1)`, [label])
    const waits: number[] = []
    for (let i = 0; i < 6; i++) {
      box.script('DELETE', { status: 503, raw: '' })
      await sweepMailbox()
      waits.push((await erasures())[0].wait)
      await query('UPDATE feedback_erasures SET next_attempt_at = now()')
    }
    expect(waits).toEqual([1, 5, 25, 125, 1440, 1440])
  })

  it.each([
    [{ status: 409, code: 'IN_PROGRESS', retryAfter: 60 }, { attempts: 0, wait: 1 }],
    [{ status: 429, code: 'RATE_LIMITED', retryAfter: 600 }, { attempts: 0, wait: 10 }],
    [{ status: 400, code: 'INVALID_PAYLOAD' }, { attempts: 1, wait: 1440 }],
  ])('%j : demande gardée', async (response, expected) => {
    const { label } = await enable()
    await query(`INSERT INTO feedback_erasures (feedback_id, label) VALUES (uuid_generate_v4(), $1)`, [label])
    box.script('DELETE', response)
    await sweepMailbox()
    expect(await erasures()).toMatchObject([{ blocked_reason: null, ...expected }])
  })

  it('installation bloquée et accord retiré : effacement quand même', async () => {
    const { label, token } = await enable()
    box.blocked.add(token)
    await consent(false)
    await query(`INSERT INTO feedback_erasures (feedback_id, label) VALUES (uuid_generate_v4(), $1)`, [label])
    await sweepMailbox()
    expect(await erasures()).toEqual([])
  })

  it('laissez-passer inconnu : demande bloquée, référence affichée, plus aucun appel', async () => {
    const { label, token } = await enable()
    const id = await pendingFeedback()
    await sweepMailbox()
    await query('DELETE FROM feedback WHERE id = $1', [id])
    box.tokens.delete(token)
    await sweepMailbox()
    await sweepMailbox()
    expect(box.calls('DELETE')).toHaveLength(1)
    expect(await erasures()).toMatchObject([{ label, blocked_reason: 'UNKNOWN_TOKEN' }])
    expect((await getSharing()).unerasableFeedbackIds).toEqual([id])

    // Références transmises : seules les demandes bloquées disparaissent.
    const runnable = '1b4e28ba-2fa1-41d2-883f-0016d3cca427'
    await query('INSERT INTO feedback_erasures (feedback_id, label) VALUES ($1, $2)', [runnable, label])
    const res = await request(testServer())
      .post('/api/admin/settings/sharing/references-sent')
      .set(as(admin, 'admin'))
      .send({ feedbackIds: [id, runnable] })
    expect(res.body.data.unerasableFeedbackIds).toEqual([])
    expect((await erasures()).map((e) => e.feedback_id)).toEqual([runnable])
  })
})

describe('Routes de test', () => {
  const allowed = process.env.ALLOW_TEST_ROUTES
  beforeAll(() => {
    process.env.ALLOW_TEST_ROUTES = 'true'
  })
  afterAll(() => {
    if (allowed === undefined) delete process.env.ALLOW_TEST_ROUTES
    else process.env.ALLOW_TEST_ROUTES = allowed
  })
  const createAdmin = () =>
    request(testServer()).post('/api/test/users').send({ email: `${EMAIL}route@example.com`, role: 'admin' })

  it('créer un admin enregistre un refus, sans remplacer une réponse existante ; la route dédiée l’efface', async () => {
    await createAdmin()
    expect((await getSharing()).choices[0].answer).toMatchObject({ granted: false })
    await consent(true)
    await createAdmin()
    expect((await getSharing()).choices[0].answer).toMatchObject({ granted: true })
    expect((await request(testServer()).delete('/api/test/sharing')).status).toBe(200)
    expect((await getSharing()).choices[0].answer).toBeNull()
  })
})
