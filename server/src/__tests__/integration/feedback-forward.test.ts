import { generateKeyPairSync } from 'node:crypto'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import * as emailSendService from '../../services/email-send.service'
import { readFeedbackForwardingEnv } from '../../config/feedbackForwarding'
import { buildIssue, forwardFeedback, sweepFeedbackForwards } from '../../services/feedback-forward.service'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()
const KEY_BASE64 = Buffer.from(PEM).toString('base64')

const VARS = ['FEEDBACK_GITHUB_REPO', 'FEEDBACK_GITHUB_APP_ID', 'FEEDBACK_GITHUB_PRIVATE_KEY_BASE64', 'FEEDBACK_INSTANCE_LABEL']
const fullEnv = (repo = 'acme/feedback') => ({
  FEEDBACK_GITHUB_REPO: repo,
  FEEDBACK_GITHUB_APP_ID: '123456',
  FEEDBACK_GITHUB_PRIVATE_KEY_BASE64: KEY_BASE64,
  FEEDBACK_INSTANCE_LABEL: 'demo',
})

let repoSeq = 0
/** Dépôt distinct par test : le client (et son jeton mémorisé) est neuf. */
function enableForwarding(): string {
  const repo = `acme/feedback-${++repoSeq}`
  Object.assign(process.env, fullEnv(repo))
  return repo
}
function disableForwarding() {
  for (const name of VARS) delete process.env[name]
}

interface GitHubFake {
  calls: Array<{ method: string; url: string; body?: unknown }>
  creates: () => Array<{ title: string; body: string; labels: string[] }>
  private: boolean
  failCreate: number
  existingIssues: Array<{ number: number; body: string }>
}

/** Faux GitHub, branché sur `fetch` : installation, jeton, dépôt, issues. */
function fakeGitHub(): GitHubFake {
  const fake: GitHubFake = {
    calls: [],
    creates: () =>
      fake.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/issues')).map((c) => c.body as never),
    private: true,
    failCreate: 0,
    existingIssues: [],
  }
  let nextIssue = 41
  jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    fake.calls.push({ method, url, body })
    const json = (status: number, payload: unknown) =>
      new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/installation')) return json(200, { id: 99 })
    if (url.endsWith('/app/installations/99/access_tokens'))
      return json(201, { token: 'ghs_test', expires_at: new Date(Date.now() + 3600_000).toISOString() })
    if (method === 'POST' && url.endsWith('/issues')) {
      if (fake.failCreate > 0) {
        fake.failCreate--
        return json(502, { message: 'Bad gateway' })
      }
      return json(201, { number: ++nextIssue })
    }
    if (method === 'GET' && url.includes('/issues?')) return json(200, fake.existingIssues)
    if (method === 'GET' && /\/repos\/[^/]+\/[^/]+$/.test(url)) return json(200, { private: fake.private })
    return json(404, { message: 'Not Found' })
  })
  return fake
}

const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
async function createUser(role: 'user' | 'admin' = 'user'): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name, role) VALUES ($1, 'Camille', 'Durand', $2) RETURNING id`,
    [`forward-${role}-${suffix()}@example.com`, role],
  )
  return result.rows[0].id
}
const tokenFor = (userId: string, role = 'user') =>
  jwt.sign({ ...sessionClaims(), userId, role }, JWT_SECRET, { expiresIn: '1h' })

const context = {
  appVersion: '0.43.0',
  path: '/me',
  viewport: { width: 390, height: 844 },
  userAgent: 'Mozilla/5.0',
  language: 'fr-FR',
  timeZone: 'Europe/Paris',
  clientTime: '2026-12-21T10:00:00+01:00',
  recentErrors: [],
}

async function insertFeedback(userId: string, status: string, extra = ''): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO feedback (user_id, type, message, context, forward_status${extra ? ', forward_attempts, forward_claimed_at' : ''})
     VALUES ($1, 'bug', 'Le bouton ne répond pas', $2, $3${extra ? `, ${extra}` : ''}) RETURNING id`,
    [userId, context, status],
  )
  return result.rows[0].id
}

async function rowOf(id: string) {
  return (
    await query<{ forward_status: string; github_issue_number: number | null; forward_attempts: number; forward_error: string | null }>(
      'SELECT forward_status, github_issue_number, forward_attempts, forward_error FROM feedback WHERE id = $1',
      [id],
    )
  ).rows[0]
}

/**
 * Attend la fin de la transmission lancée sans attente par la requête : rien
 * n'expose sa promesse, on relit la ligne en rendant la main à la boucle
 * d'événements entre deux lectures (aucun délai d'horloge).
 */
async function settled(id: string) {
  for (let i = 0; i < 500; i++) {
    const row = await rowOf(id)
    if (!['pending', 'sending'].includes(row.forward_status)) return row
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  throw new Error('transmission non terminée')
}

describe('Configuration du transfert', () => {
  it('aucune variable : transfert désactivé', () => {
    expect(readFeedbackForwardingEnv({})).toBeNull()
  })

  it('configuration partielle : erreur qui nomme les variables manquantes sans les valeurs', () => {
    const env = { FEEDBACK_GITHUB_REPO: 'acme/secret-repo', FEEDBACK_GITHUB_PRIVATE_KEY_BASE64: KEY_BASE64 }
    let message = ''
    try {
      readFeedbackForwardingEnv(env)
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toMatch(/FEEDBACK_GITHUB_APP_ID, FEEDBACK_INSTANCE_LABEL/)
    expect(message).not.toContain('secret-repo')
    expect(message).not.toContain(KEY_BASE64.slice(0, 20))
  })

  it.each([
    ['FEEDBACK_GITHUB_REPO', 'pas-un-depot'],
    ['FEEDBACK_GITHUB_APP_ID', 'abc'],
    ['FEEDBACK_INSTANCE_LABEL', 'Démo École'],
    ['FEEDBACK_GITHUB_PRIVATE_KEY_BASE64', Buffer.from('pas une clé').toString('base64')],
    [
      'FEEDBACK_GITHUB_PRIVATE_KEY_BASE64',
      Buffer.from(
        generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      ).toString('base64'),
    ],
  ])('%s invalide : refus nommé', (name, value) => {
    expect(() => readFeedbackForwardingEnv({ ...fullEnv(), [name]: value })).toThrow(name)
  })

  it('configuration complète : dépôt, App, clé, label', () => {
    expect(readFeedbackForwardingEnv(fullEnv())).toMatchObject({ owner: 'acme', repo: 'feedback', appId: '123456', instanceLabel: 'demo' })
  })
})

describe("Contenu de l'issue", () => {
  const row = {
    id: '1b4e28ba-2fa1-11d2-883f-0016d3cca427',
    type: 'bug' as const,
    message: 'Voir ```` ici @admin #12 <img src=x>',
    context: { ...context, role: 'user' },
    created_at: new Date('2026-12-21T09:00:00Z'),
    forward_attempts: 1,
  }

  it('titre neutre, marqueur en première ligne, clôture plus longue que le message, labels', () => {
    const issue = buildIssue(row, 'demo')
    expect(issue.title).toBe('[bug] Signalement demo 1b4e28ba')
    expect(issue.body.split('\n')[0]).toBe('<!-- timepick-feedback:1b4e28ba-2fa1-11d2-883f-0016d3cca427 -->')
    expect(issue.body).toContain('`````text\nVoir ```` ici @admin #12 <img src=x>\n`````')
    expect(issue.labels).toEqual(['feedback', 'bug', 'triage', 'demo'])
  })

  it('valeur du navigateur piégée (saut de ligne, mention) : seulement dans le bloc JSON', () => {
    const issue = buildIssue({ ...row, message: 'ok', context: { ...context, appVersion: '1\n@admin #1' } }, 'demo')
    const [beforeContext, contextBlock] = issue.body.split('### Contexte')
    expect(beforeContext).not.toContain('@admin')
    expect(contextBlock).toContain('"appVersion": "1\\n@admin #1"')
  })
})

describe('Transmission vers GitHub', () => {
  let member: string
  let sendAck: jest.SpyInstance

  beforeEach(async () => {
    sendAck = jest.spyOn(emailSendService, 'sendFeedbackAcknowledgementEmail').mockResolvedValue(true)
    await startTestTransaction()
    member = await createUser()
  })

  afterEach(async () => {
    await rollbackTestTransaction()
    jest.restoreAllMocks()
    disableForwarding()
  })

  const post = (type: string, userId = member) =>
    request(testServer())
      .post('/api/me/feedback')
      .set('Authorization', `Bearer ${tokenFor(userId)}`)
      .send({ type, message: 'Le bouton ne répond pas', context })

  it("bug : 201 forwarded, issue créée sans aucune donnée d'identité, numéro enregistré", async () => {
    enableForwarding()
    const github = fakeGitHub()
    const res = await post('bug')

    expect(res.status).toBe(201)
    expect(res.body.data).toMatchObject({ forwarded: true })
    expect(sendAck).toHaveBeenCalledWith(expect.objectContaining({ forwarded: true }))
    const row = await settled(res.body.data.id)
    expect(row).toMatchObject({ forward_status: 'sent', github_issue_number: 42, forward_attempts: 1 })

    const [issue] = github.creates()
    const sent = JSON.stringify(issue)
    expect(sent).not.toMatch(/Camille|Durand|forward-user-|@example\.com/)
    expect(sent).not.toContain(member)
    expect(issue.title).not.toContain('bouton')
    // Jeton d'installation réduit au dépôt de retours et aux issues.
    const tokenCall = github.calls.find((c) => c.url.endsWith('/access_tokens'))
    expect(tokenCall?.body).toEqual({ repositories: [expect.stringMatching(/^feedback-/)], permissions: { issues: 'write', metadata: 'read' } })
  })

  it('question : jamais transmise, aucun appel à GitHub', async () => {
    enableForwarding()
    const github = fakeGitHub()
    const res = await post('question')
    expect(res.body.data.forwarded).toBe(false)
    expect((await rowOf(res.body.data.id)).forward_status).toBe('disabled')
    expect(github.calls).toHaveLength(0)
  })

  it('sans configuration : disabled, aucun appel à GitHub, drapeau public faux', async () => {
    const github = fakeGitHub()
    const res = await post('bug')
    expect(res.body.data.forwarded).toBe(false)
    expect((await rowOf(res.body.data.id)).forward_status).toBe('disabled')
    expect(github.calls).toHaveLength(0)
    const config = await request(testServer()).get('/api/public/config')
    expect(config.body.data.feedbackForwarding).toBe(false)
  })

  it('drapeau public vrai quand le transfert est configuré', async () => {
    enableForwarding()
    const config = await request(testServer()).get('/api/public/config')
    expect(config.body.data.feedbackForwarding).toBe(true)
  })

  it('GitHub en échec : 201 quand même, retour en failed avec son erreur', async () => {
    enableForwarding()
    const github = fakeGitHub()
    github.failCreate = 1
    const res = await post('idea')
    expect(res.status).toBe(201)
    const row = await settled(res.body.data.id)
    expect(row.forward_status).toBe('failed')
    expect(row.forward_error).toMatch(/502/)
    expect(row.forward_error).not.toContain('ghs_test')
  })

  it('dépôt non privé : rien n’est écrit, transfert refusé', async () => {
    enableForwarding()
    const github = fakeGitHub()
    github.private = false
    const id = await insertFeedback(member, 'pending')
    expect(await forwardFeedback(id)).toBe('failed')
    expect(github.creates()).toHaveLength(0)
    expect((await rowOf(id)).forward_error).toMatch(/n'est pas privé/)
  })

  it('réclamation concurrente : une seule création', async () => {
    enableForwarding()
    const github = fakeGitHub()
    const id = await insertFeedback(member, 'pending')
    const outcomes = await Promise.all([forwardFeedback(id), forwardFeedback(id), forwardFeedback(id)])
    expect(outcomes.filter((o) => o === 'sent')).toHaveLength(1)
    expect(github.creates()).toHaveLength(1)
  })

  it('reprise : issue retrouvée par son marqueur en tête, pas de doublon ; marqueur cité dans un message ignoré', async () => {
    enableForwarding()
    const github = fakeGitHub()
    const id = await insertFeedback(member, 'failed', `1, now() - interval '2 minutes'`)
    github.existingIssues = [
      { number: 7, body: `Citation : <!-- timepick-feedback:${id} -->` },
      { number: 8, body: `<!-- timepick-feedback:${id} -->\n**Type** : bug` },
    ]
    expect(await forwardFeedback(id)).toBe('sent')
    expect(github.creates()).toHaveLength(0)
    expect(await rowOf(id)).toMatchObject({ forward_status: 'sent', github_issue_number: 8, forward_attempts: 2 })
  })

  it('jeton mémorisé : deux transmissions, un seul jeton demandé', async () => {
    enableForwarding()
    const github = fakeGitHub()
    await forwardFeedback(await insertFeedback(member, 'pending'))
    await forwardFeedback(await insertFeedback(member, 'pending'))
    expect(github.calls.filter((c) => c.url.endsWith('/access_tokens'))).toHaveLength(1)
    expect(github.creates()).toHaveLength(2)
  })

  it('balayage : délai croissant et 5 tentatives automatiques au plus ; sending abandonné repris', async () => {
    enableForwarding()
    const github = fakeGitHub()
    // now() est figé au début de la transaction de test : les décalages sont relatifs à lui.
    const due = await insertFeedback(member, 'failed', `2, now() - interval '6 minutes'`) // délai 5 min écoulé
    const early = await insertFeedback(member, 'failed', `3, now() - interval '20 minutes'`) // délai 25 min non écoulé
    const exhausted = await insertFeedback(member, 'failed', `5, now() - interval '1 day'`)
    const stale = await insertFeedback(member, 'sending', `1, now() - interval '11 minutes'`)
    const pending = await insertFeedback(member, 'pending')

    await sweepFeedbackForwards()

    expect((await rowOf(due)).forward_status).toBe('sent')
    expect((await rowOf(early)).forward_status).toBe('failed')
    expect((await rowOf(exhausted)).forward_status).toBe('failed')
    expect((await rowOf(stale)).forward_status).toBe('sent')
    expect((await rowOf(pending)).forward_status).toBe('sent')
    expect(github.creates()).toHaveLength(3)
  })

  it('plafond horaire : au-delà de 30 transmissions sur l’heure, le retour attend', async () => {
    enableForwarding()
    const github = fakeGitHub()
    await query(
      `INSERT INTO feedback (user_id, type, message, forward_status, forward_attempts, forward_claimed_at, github_issue_number)
       SELECT $1, 'bug', 'x', 'sent', 1, now() - interval '5 minutes', 1000 + g FROM generate_series(1, 30) g`,
      [member],
    )
    const id = await insertFeedback(member, 'pending')
    expect(await forwardFeedback(id)).toBe('capped')
    expect((await rowOf(id)).forward_status).toBe('pending')
    expect(github.creates()).toHaveLength(0)
  })

  describe('POST /api/admin/feedback/:id/forward', () => {
    let admin: string
    beforeEach(async () => {
      admin = await createUser('admin')
    })
    const retry = (id: string, userId = admin, role = 'admin') =>
      request(testServer())
        .post(`/api/admin/feedback/${id}/forward`)
        .set('Authorization', `Bearer ${tokenFor(userId, role)}`)

    it('réservé à l’admin', async () => {
      const id = await insertFeedback(member, 'failed', `5, now()`)
      expect((await retry(id, member, 'user')).status).toBe(403)
    })

    it('transmission en cours ailleurs : 200, détail en sending, aucun appel à GitHub', async () => {
      enableForwarding()
      const github = fakeGitHub()
      const id = await insertFeedback(member, 'sending', `1, now()`)
      const res = await retry(id)
      expect(res.status).toBe(200)
      expect(res.body.data.forwardStatus).toBe('sending')
      expect(github.calls).toHaveLength(0)
    })

    it('App réinstallée : après un 404, la tentative suivante redemande installation et jeton', async () => {
      enableForwarding()
      const github = fakeGitHub()
      const first = await insertFeedback(member, 'pending')
      await forwardFeedback(first)
      const spy = global.fetch as jest.Mock
      const base = spy.getMockImplementation()!
      spy.mockImplementationOnce(async () => new Response('{"message":"Not Found"}', { status: 404 }))
      const second = await insertFeedback(member, 'pending')
      expect(await forwardFeedback(second)).toBe('failed')
      spy.mockImplementation(base)
      await query(`UPDATE feedback SET forward_status = 'pending' WHERE id = $1`, [second])
      expect(await forwardFeedback(second)).toBe('sent')
      expect(github.calls.filter((c) => c.url.endsWith('/installation'))).toHaveLength(2)
    })

    it('après 5 échecs, « Réessayer » transmet et renvoie le détail à jour', async () => {
      enableForwarding()
      fakeGitHub()
      const id = await insertFeedback(member, 'failed', `5, now()`)
      const res = await retry(id)
      expect(res.status).toBe(200)
      expect(res.body.data).toMatchObject({ id, forwardStatus: 'sent', githubIssueNumber: 42 })
    })

    it.each([
      ['transfert non configuré', 'failed', false],
      ['retour reçu transfert éteint', 'disabled', true],
      ['déjà transmis', 'sent', true],
    ])('%s : 409 FEEDBACK_FORWARD_NOT_ALLOWED', async (_label, status, configured) => {
      if (configured) enableForwarding()
      const github = fakeGitHub()
      const id = await insertFeedback(member, status)
      const res = await retry(id)
      expect(res.status).toBe(409)
      expect(res.body.error.code).toBe('FEEDBACK_FORWARD_NOT_ALLOWED')
      expect(github.calls).toHaveLength(0)
    })

    it('plafond horaire : 429 FEEDBACK_FORWARD_RATE_LIMITED', async () => {
      enableForwarding()
      fakeGitHub()
      await query(
        `INSERT INTO feedback (user_id, type, message, forward_status, forward_attempts, forward_claimed_at, github_issue_number)
         SELECT $1, 'bug', 'x', 'sent', 1, now(), 2000 + g FROM generate_series(1, 30) g`,
        [member],
      )
      const id = await insertFeedback(member, 'failed', `1, now() - interval '1 day'`)
      const res = await retry(id)
      expect(res.status).toBe(429)
      expect(res.body.error.code).toBe('FEEDBACK_FORWARD_RATE_LIMITED')
    })
  })
})
