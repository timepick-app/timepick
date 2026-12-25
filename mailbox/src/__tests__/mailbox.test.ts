import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import request from 'supertest'
import { createApp } from '../app'
import { CliError, runCli } from '../cli'
import { ConfigError, readConfig } from '../config'
import { createPool, LOCKS } from '../db'
import { migrate } from '../migrate'
import { generatePassword } from '../auth'
import { buildAlert, sendDueAlert, type Mail } from '../alerts'
import { purgeExpired } from '../deliveries'

const pool = createPool(process.env.MAILBOX_TEST_DATABASE_URL!)
let glitchtip: { url: string; auth: string; event: Record<string, unknown> }[]
let glitchtipFault: 'network' | Response | null
let password: string
let passwordHash: string
let app: ReturnType<typeof createApp>
let errorLog: jest.SpyInstance
let ipSeq = 0

const GLITCHTIP_DSN = 'https://cle@errors.test/3'
const newApp = (glitchtipDsn: string | null = GLITCHTIP_DSN) =>
  createApp({ pool, glitchtipDsn, passwordHash })
const newIp = () => `10.0.${ipSeq >> 8}.${ipSeq++ & 255}`

beforeAll(async () => {
  ;({ password, hash: passwordHash } = await generatePassword())
  jest.spyOn(console, 'log').mockImplementation(() => undefined)
  // Deux conteneurs démarrés ensemble, puis un redémarrage.
  await Promise.all([migrate(pool), migrate(pool)])
  await migrate(pool)
})
beforeEach(async () => {
  await pool.query('TRUNCATE messages, deliveries, error_counts, installations, sessions')
  await pool.query('UPDATE settings SET registrations_open = true, last_alert_at = NULL')
  errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined)
  glitchtip = []
  glitchtipFault = null
  // Seul appel sortant du service, hors e-mail.
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (glitchtipFault === 'network') throw new Error('réseau coupé')
    if (glitchtipFault) return glitchtipFault
    const lines = String(init?.body).split('\n')
    const headers = init?.headers as Record<string, string>
    glitchtip.push({ url: String(input), auth: headers['X-Sentry-Auth'], event: JSON.parse(lines[2]) })
    return new Response('{}')
  })
  app = newApp()
})
afterEach(() => jest.restoreAllMocks())
afterAll(() => pool.end())

const body = (overrides: Record<string, unknown> = {}) => ({
  type: 'bug',
  message: 'Le bouton @jensen ne répond pas ```',
  receivedAt: '2026-12-23T10:00:00.000Z',
  context: {
    role: 'user',
    appVersion: '0.43.1',
    path: '/me?token=secret',
    viewport: { width: 390, height: 800 },
    userAgent: 'UA',
    language: 'fr',
    timeZone: 'Europe/Paris',
    clientTime: '2026-12-23T10:00:00.000Z',
    recentErrors: [],
  },
  ...overrides,
})

async function register(): Promise<{ label: string; token: string }> {
  const res = await request(app).post('/v1/installations').set('X-Forwarded-For', newIp()).expect(201)
  return res.body.data
}
const put = (token: string, id: string, payload: unknown = body(), target = app) =>
  request(target)
    .put(`/v1/feedback/${id}`)
    .set('X-Forwarded-For', newIp())
    .set('Authorization', `Bearer ${token}`)
    .send(payload as object)
const del = (token: string, id: string, target = app) =>
  request(target).delete(`/v1/feedback/${id}`).set('X-Forwarded-For', newIp()).set('Authorization', `Bearer ${token}`)
const refusal = (res: request.Response) => [res.status, res.body.error?.code]
const cli = (...args: string[]) => runCli(args, pool)

/** `count` dépôts comptés dans les plafonds, il y a `age`. */
async function seedDeliveries(label: string, count: number, age: string): Promise<void> {
  await pool.query(
    `INSERT INTO deliveries (installation_id, feedback_id, number, created_at)
     SELECT id, gen_random_uuid(), nextval('delivery_number'), now() - $3::interval FROM installations, generate_series(1, $2) WHERE label = $1`,
    [label, count, age],
  )
}

it('mise à jour d’une base d’avant : dépôts aboutis reconnus, inachevés repris, effacés refusés', async () => {
  await pool.query('DROP SCHEMA IF EXISTS avant CASCADE')
  await pool.query('CREATE SCHEMA avant')
  const url = new URL(process.env.MAILBOX_TEST_DATABASE_URL!)
  url.searchParams.set('options', '-c search_path=avant')
  const old = createPool(url.toString())
  try {
    await old.query('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())')
    for (const file of ['001_init.sql', '002_error_reports.sql']) {
      await old.query(readFileSync(path.join(__dirname, '../migrations', file), 'utf8'))
      await old.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file])
    }
    const target = createApp({ pool: old, glitchtipDsn: null, passwordHash })
    const { token } = (await request(target).post('/v1/installations').set('X-Forwarded-For', newIp()).expect(201)).body.data
    const [delivered, unfinished, erased, erasing] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    const seed = (id: string, values: string) =>
      old.query(
        `INSERT INTO deliveries (installation_id, feedback_id, issue_number, delivered_at, erase_requested_at, erased_at)
         SELECT id, $1, ${values} FROM installations`,
        [id],
      )
    await seed(delivered, '41, now(), NULL, NULL')
    await seed(unfinished, '43, NULL, NULL, NULL')
    await seed(erased, '42, now(), now(), now()')
    await seed(erasing, '44, now(), now(), NULL')
    await migrate(old)
    expect((await put(token, delivered, body(), target).expect(200)).body.data.issueNumber).toBe(41)
    expect((await put(token, unfinished, body(), target).expect(200)).body.data.issueNumber).toBe(45)
    for (const id of [erased, erasing]) expect(refusal(await put(token, id, body(), target))).toEqual([410, 'ERASED'])
  } finally {
    await old.end()
    await pool.query('DROP SCHEMA avant CASCADE')
  }
})

describe('inscription', () => {
  it('donne une étiquette anonyme et un laissez-passer gardé haché', async () => {
    const { label, token } = await register()
    expect(label).toMatch(/^inst-[0-9a-f]{6}$/)
    const { rows } = await pool.query('SELECT i::text AS row FROM installations i')
    expect(rows[0].row).not.toContain(token)
  })

  it('arrêtée : refuse les nouvelles, sert les existantes', async () => {
    const { token } = await register()
    await cli('registrations', 'close')
    expect(refusal(await request(app).post('/v1/installations'))).toEqual([403, 'REGISTRATION_CLOSED'])
    await put(token, randomUUID()).expect(200)
    await cli('registrations', 'open')
    await register()
  })

  it('limite les inscriptions par IP, celle vue par le proxy', async () => {
    const attempt = (forwarded = '192.0.2.1') =>
      request(app).post('/v1/installations').set('X-Forwarded-For', forwarded)
    for (let i = 0; i < 5; i++) await attempt().expect(201)
    const res = await attempt()
    expect(refusal(res)).toEqual([429, 'RATE_LIMITED'])
    expect(Number(res.get('Retry-After'))).toBeGreaterThan(80_000)
    // Adresse ajoutée par le client devant la sienne : ignorée.
    await attempt('203.0.113.7, 192.0.2.1').expect(429)
    await attempt('192.0.2.2').expect(201)
  })

  it('une connexion coupée avant la réponse compte dans le plafond par IP', async () => {
    const server = app.listen(0)
    const { port } = server.address() as AddressInfo
    const lock = await pool.connect()
    try {
      for (let i = 0; i < 6; i++) {
        // Inscription retenue en base, le temps de couper la connexion.
        await lock.query('SELECT pg_advisory_lock($1)', [LOCKS.registrations])
        const req = http.request({
          port,
          method: 'POST',
          path: '/v1/installations',
          headers: { 'X-Forwarded-For': '192.0.2.3' },
        })
        req.on('error', () => undefined)
        const received = once(server, 'request')
        req.end()
        const [, res] = (await received) as [unknown, http.ServerResponse]
        req.destroy()
        await once(res, 'close')
        await lock.query('SELECT pg_advisory_unlock($1)', [LOCKS.registrations])
      }
      await request(server).post('/v1/installations').set('X-Forwarded-For', '192.0.2.3').expect(429)
    } finally {
      lock.release()
      server.close()
    }
  })

  it('limite les inscriptions de la journée, toutes IP confondues', async () => {
    await pool.query(
      `INSERT INTO installations (label, token_hash) SELECT 'x-' || n, int4send(n) FROM generate_series(1, 50) n`,
    )
    expect(refusal(await request(app).post('/v1/installations'))).toEqual([429, 'RATE_LIMITED'])
  })
})

const stored = async () =>
  (await pool.query('SELECT d.number, m.type, m.message, m.context FROM messages m JOIN deliveries d USING (installation_id, feedback_id) ORDER BY d.number')).rows

describe('dépôt', () => {
  it('range le message et rend son numéro, sans les paramètres des adresses', async () => {
    const { token } = await register()
    const at = '2026-12-23T10:00:00.000Z'
    const recentErrors = [{ kind: 'api', method: 'GET', url: '/api/x?token=secret', status: 500, code: null, at }]
    const res = await put(token, randomUUID(), body({ context: { ...body().context, recentErrors } })).expect(200)
    expect(Number.isInteger(res.body.data.issueNumber)).toBe(true)
    const rows = await stored()
    expect(rows).toMatchObject([
      {
        number: res.body.data.issueNumber,
        type: 'bug',
        message: 'Le bouton @jensen ne répond pas ```',
        context: { path: '/me', recentErrors: [{ url: '/api/x' }] },
      },
    ])
    expect(JSON.stringify(rows)).not.toContain('secret')
  })

  it('accepte les sauts de ligne Windows', async () => {
    const { token } = await register()
    await put(token, randomUUID(), body({ message: 'un\r\ndeux\rtrois' })).expect(200)
    expect((await stored())[0].message).toBe('un\ndeux\ntrois')
  })

  it('accepte un émoji coupé et un caractère nul, refuse une date impossible', async () => {
    const { token } = await register()
    const context = { ...body().context, userAgent: `${'a'.repeat(511)}😀`, language: 'f\0r' }
    await put(token, randomUUID(), body({ context })).expect(200)
    expect((await stored())[0].context).toMatchObject({ language: 'fr' })
    for (const receivedAt of ['0000-01-01T00:00:00Z', '2026-01-01T00:00:00+23:00']) {
      expect(refusal(await put(token, randomUUID(), body({ receivedAt })))).toEqual([400, 'INVALID_PAYLOAD'])
    }
    await put(token, randomUUID(), body({ receivedAt: '2026-01-01T00:00:00.000+05:30' })).expect(200)
  })

  it('rejoué, même en majuscules ou sur un autre conteneur : même numéro, un seul message', async () => {
    const { token } = await register()
    const id = randomUUID()
    const results = await Promise.all([
      put(token, id),
      put(token, id.toUpperCase()),
      put(token, id, body(), newApp()),
    ])
    expect(results.map((res) => res.status)).toEqual([200, 200, 200])
    expect(new Set(results.map((res) => res.body.data.issueNumber)).size).toBe(1)
    expect(await stored()).toHaveLength(1)
  })
})

describe('erreurs techniques', () => {
  const report = (overrides: Record<string, unknown> = {}) => ({
    source: 'browser',
    userAgent: 'Mozilla/5.0 Firefox/140.0',
    event: {
      event_id: 'a'.repeat(32),
      timestamp: 1766570000,
      release: 'timepick@0.48.0',
      request: { url: 'https://asso.test/login?token=secret', headers: { Cookie: 'secret' }, cookies: 'secret' },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'x is undefined',
            stacktrace: { frames: [{ filename: 'https://asso.test/a.js?secret', lineno: 1, vars: { nom: 'secret' } }] },
          },
        ],
      },
      user: { id: 'secret' },
      server_name: 'secret',
      breadcrumbs: [{ message: 'button[aria-label="secret"]' }],
      tags: { installation: 'secret' },
      extra: { a: 'secret' },
      contexts: { a: { b: 'secret' } },
    },
    ...overrides,
  })
  const post = (token: string, payload: unknown = report(), { target = app, ip = newIp() } = {}) =>
    request(target)
      .post('/v1/errors')
      .set('X-Forwarded-For', ip)
      .set('Authorization', `Bearer ${token}`)
      .send(payload as object)
  const seedErrors = (label: string, count: number, age = '0') =>
    pool.query(
      `INSERT INTO error_counts SELECT id, date_trunc('hour', now() - $3::interval), $2 FROM installations WHERE label = $1`,
      [label, count, age],
    )

  it("transmet l'erreur sous l'étiquette de l'installation, sans rien d'autre que la liste blanche", async () => {
    const { label, token } = await register()
    await post(token).expect(202)
    expect(glitchtip).toHaveLength(1)
    const [{ url, auth, event }] = glitchtip
    expect(url).toBe('https://errors.test/api/3/envelope/')
    expect(auth).toContain('sentry_key=cle')
    expect(event).toMatchObject({
      platform: 'javascript',
      release: 'timepick@0.48.0',
      tags: { installation: label, source: 'browser' },
      request: { url: 'https://asso.test/login', headers: { 'User-Agent': 'Mozilla/5.0 Firefox/140.0' } },
      exception: { values: [{ type: 'TypeError', value: 'x is undefined' }] },
    })
    expect(JSON.stringify(event)).not.toContain('secret')
  })

  it('refuse un inconnu, une installation bloquée, un contenu illisible ou trop gros', async () => {
    const { label, token } = await register()
    expect(refusal(await post('faux'))).toEqual([401, 'UNKNOWN_TOKEN'])
    expect(refusal(await post(token, report({ source: 'autre' })))).toEqual([400, 'INVALID_PAYLOAD'])
    expect(refusal(await post(token, report({ userAgent: 'x'.repeat(130 * 1024) })))).toEqual([413, 'PAYLOAD_TOO_LARGE'])
    await cli('block', label)
    expect(refusal(await post(token))).toEqual([403, 'INSTALLATION_BLOCKED'])
    expect(glitchtip).toHaveLength(0)
  })

  it("plafonne par installation et par heure, sans toucher aux retours ni aux autres", async () => {
    const [first, second] = [await register(), await register()]
    await seedErrors(first.label, 59)
    await seedErrors(first.label, 60, '1 hour')
    await post(first.token).expect(202)
    const res = await post(first.token)
    expect(refusal(res)).toEqual([429, 'RATE_LIMITED'])
    expect(Number(res.get('Retry-After'))).toBeLessThanOrEqual(3600)
    await post(second.token).expect(202)
    await put(first.token, randomUUID()).expect(200)
  })

  it('plafonne la journée d’une installation sans toucher aux autres', async () => {
    const [first, second] = [await register(), await register()]
    await seedErrors(first.label, 199, '3 hours')
    await post(first.token).expect(202)
    expect(refusal(await post(first.token))).toEqual([429, 'RATE_LIMITED'])
    await post(second.token).expect(202)
    expect(await cli('list')).toMatch(new RegExp(`${first.label} .*200 erreur\\(s\\) sur 24 h`))
  })

  it('transmet le navigateur même sans adresse de page', async () => {
    const { token } = await register()
    await post(token, { source: 'browser', userAgent: 'Firefox/140.0', event: { event_id: 'c'.repeat(32) } }).expect(202)
    expect(glitchtip[0].event.request).toEqual({ headers: { 'User-Agent': 'Firefox/140.0' } })
  })

  it('plafonne la journée, toutes installations confondues, et oublie la veille', async () => {
    const [first, second] = [await register(), await register()]
    await seedErrors(first.label, 1000, '3 hours')
    expect(refusal(await post(second.token))).toEqual([429, 'RATE_LIMITED'])
    await pool.query(`UPDATE error_counts SET hour = hour - interval '1 day'`)
    await post(second.token).expect(202)
  })

  it("le plafond d'erreurs par IP laisse passer retours et effacements de la même IP", async () => {
    const { token } = await register()
    const ip = newIp()
    for (let i = 0; i < 60; i++) await post('faux', {}, { ip }).expect(401)
    await post(token, report(), { ip }).expect(429)
    await del(token, randomUUID()).set('X-Forwarded-For', ip).expect(204)
  })

  it('GlitchTip absent, en panne ou saturé : refus distincts, retours intacts', async () => {
    const { token } = await register()
    expect(refusal(await post(token, report(), { target: newApp(null) }))).toEqual([503, 'UPSTREAM_UNAVAILABLE'])
    glitchtipFault = 'network'
    expect(refusal(await post(token))).toEqual([503, 'UPSTREAM_UNAVAILABLE'])
    glitchtipFault = new Response('', { status: 429, headers: { 'Retry-After': '120' } })
    const res = await post(token)
    expect(refusal(res)).toEqual([429, 'RATE_LIMITED'])
    expect(res.get('Retry-After')).toBe('120')
    await put(token, randomUUID()).expect(200)
    expect(JSON.stringify(errorLog.mock.calls)).not.toMatch(/undefined|asso\.test/)
  })

  it('dirige une installation vers son propre projet, puis vers le projet commun', async () => {
    const { label, token } = await register()
    await cli('errors-project', label, 'https://ecole@errors.test/7')
    await post(token).expect(202)
    expect(await cli('list')).toContain('1 erreur(s) sur 24 h, projet propre')
    await cli('errors-project', label, 'default')
    await post(token).expect(202)
    expect(glitchtip.map(({ url }) => url)).toEqual([
      'https://errors.test/api/7/envelope/',
      'https://errors.test/api/3/envelope/',
    ])
    await expect(cli('errors-project', label, 'http://sans-cle/7')).rejects.toThrow(CliError)
    await expect(cli('errors-project', 'inconnue', 'default')).rejects.toThrow(CliError)
  })
})

describe('refus distincts', () => {
  it('laissez-passer absent ou faux', async () => {
    expect(refusal(await request(app).put(`/v1/feedback/${randomUUID()}`).send(body()))).toEqual([401, 'UNKNOWN_TOKEN'])
    expect(refusal(await put('faux', randomUUID()))).toEqual([401, 'UNKNOWN_TOKEN'])
    expect(refusal(await del('faux', randomUUID()))).toEqual([401, 'UNKNOWN_TOKEN'])
  })

  it('contenu, taille, version', async () => {
    const { token } = await register()
    const id = randomUUID()
    expect(refusal(await put(token, id, body({ type: 'question' })))).toEqual([400, 'INVALID_PAYLOAD'])
    expect(refusal(await put(token, id, body({ email: 'a@b.c' })))).toEqual([400, 'INVALID_PAYLOAD'])
    expect(refusal(await put(token, id, body({ message: 'x'.repeat(5001) })))).toEqual([400, 'INVALID_PAYLOAD'])
    expect(refusal(await put(token, id, body({ message: 'a\u0000b' })))).toEqual([400, 'INVALID_PAYLOAD'])
    expect(refusal(await put(token, id, body({ context: { ...body().context, email: 'a@b.c' } })))).toEqual([
      400,
      'INVALID_PAYLOAD',
    ])
    expect(refusal(await put(token, 'pas-un-uuid'))).toEqual([400, 'INVALID_PAYLOAD'])
    expect(refusal(await put(token, id).set('Content-Type', 'application/json').send('{"message": "bouton'))).toEqual([
      400,
      'INVALID_PAYLOAD',
    ])
    expect(refusal(await put(token, id, body({ message: 'x'.repeat(70_000) })))).toEqual([413, 'PAYLOAD_TOO_LARGE'])
    expect(refusal(await request(app).put(`/v2/feedback/${id}`))).toEqual([404, 'UNSUPPORTED_VERSION'])
    expect(refusal(await request(app).get('/v1/feedback'))).toEqual([404, 'NOT_FOUND'])
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('bouton')
    expect(await stored()).toEqual([])
  })

  it('installation bloquée : dépôt refusé, effacement accepté', async () => {
    const { label, token } = await register()
    const id = randomUUID()
    await put(token, id).expect(200)
    await cli('block', label)
    expect(refusal(await put(token, randomUUID()))).toEqual([403, 'INSTALLATION_BLOCKED'])
    await del(token, id).expect(204)
    expect(await stored()).toEqual([])
    await cli('unblock', label)
    await put(token, randomUUID()).expect(200)
  })
})

describe('plafonds', () => {
  it('par installation et par heure, sans gêner les autres ni les effacements', async () => {
    const [a, b] = [await register(), await register()]
    await seedDeliveries(a.label, 30, '50 minutes')
    const id = randomUUID()
    const res = await put(a.token, id)
    expect(refusal(res)).toEqual([429, 'RATE_LIMITED'])
    expect(Number(res.get('Retry-After'))).toBeGreaterThan(590)
    expect(Number(res.get('Retry-After'))).toBeLessThanOrEqual(600)
    await put(b.token, randomUUID()).expect(200)
    await del(a.token, id).expect(204)
    await pool.query(`UPDATE deliveries SET created_at = created_at - interval '15 minutes'`)
    await put(a.token, randomUUID()).expect(200)
  })

  it('un renvoi passe même une fois le plafond atteint', async () => {
    const { label, token } = await register()
    await seedDeliveries(label, 29, '10 minutes')
    const id = randomUUID()
    await put(token, id).expect(200)
    await put(token, randomUUID()).expect(429)
    await put(token, id).expect(200)
  })

  it('le dernier droit ne sert qu’une fois sous deux dépôts simultanés', async () => {
    const { label, token } = await register()
    await seedDeliveries(label, 29, '10 minutes')
    const statuses = (await Promise.all([put(token, randomUUID()), put(token, randomUUID())])).map((res) => res.status)
    expect(statuses.sort()).toEqual([200, 429])
  })

  it('global : 200 retours par heure', async () => {
    const [a, b] = [await register(), await register()]
    await seedDeliveries(a.label, 200, '30 minutes')
    expect(refusal(await put(b.token, randomUUID()))).toEqual([429, 'RATE_LIMITED'])
  })

  it("300 messages non traités au plus par installation, sans gêner les autres", async () => {
    const [a, b] = [await register(), await register()]
    await seedDeliveries(a.label, 300, '2 days')
    await pool.query(
      `INSERT INTO messages (installation_id, feedback_id, type, message, received_at, context)
       SELECT installation_id, feedback_id, 'bug', 'x', now(), '{}' FROM deliveries`,
    )
    expect(refusal(await put(a.token, randomUUID()))).toEqual([429, 'RATE_LIMITED'])
    await put(b.token, randomUUID()).expect(200)
  })

  it('60 requêtes par minute et par IP', async () => {
    const get = (forwarded = '192.0.2.9') => request(app).get('/status').set('X-Forwarded-For', forwarded)
    for (let i = 0; i < 60; i++) await get().expect(200)
    expect(refusal(await get())).toEqual([429, 'RATE_LIMITED'])
    await get('203.0.113.7, 192.0.2.9').expect(429)
    await get('192.0.2.10').expect(200)
  })
})

describe('effacement', () => {
  it('efface le message, puis refuse tout nouveau dépôt', async () => {
    const { token } = await register()
    const id = randomUUID()
    await put(token, id).expect(200)
    await del(token, id).expect(204)
    expect(await stored()).toEqual([])
    await del(token, id).expect(204)
    expect(refusal(await put(token, id))).toEqual([410, 'ERASED'])
  })

  it("n'atteint jamais le message d'une autre installation", async () => {
    const [a, b] = [await register(), await register()]
    const id = randomUUID()
    await put(a.token, id).expect(200)
    await del(b.token, id).expect(204)
    expect(await stored()).toHaveLength(1)
  })

  it('retour inconnu : accepté, puis dépôt refusé', async () => {
    const { token } = await register()
    const id = randomUUID()
    await del(token, id).expect(204)
    expect(refusal(await put(token, id))).toEqual([410, 'ERASED'])
  })

  it('12 mois après la réception, le message et sa trace disparaissent', async () => {
    const { token } = await register()
    const [old, recent] = [randomUUID(), randomUUID()]
    await put(token, old).expect(200)
    const kept = await put(token, recent).expect(200)
    const age = (id: string, value: string) =>
      pool.query('UPDATE deliveries SET created_at = now() - $2::interval WHERE feedback_id = $1', [id, value])
    await age(old, '12 months 1 day')
    await age(recent, '11 months')
    await purgeExpired(pool)
    expect((await stored()).map((row) => row.number)).toEqual([kept.body.data.issueNumber])
    expect((await pool.query('SELECT 1 FROM deliveries')).rows).toHaveLength(1)
  })
})

describe('gestion', () => {
  it('renomme, refuse un nom pris, invalide ou inconnu', async () => {
    const [a, b] = [await register(), await register()]
    await put(a.token, randomUUID()).expect(200)
    await cli('rename', a.label, 'demo')
    expect(await cli('list')).toMatch(/demo {2}active .* 1 retour\(s\)/)
    for (const args of [
      [b.label, 'demo'],
      [b.label, 'École'],
      ['inconnue', 'x'],
    ]) {
      await expect(cli('rename', ...args)).rejects.toThrow(CliError)
    }
    await expect(cli('block', 'inconnue')).rejects.toThrow(CliError)
    await expect(cli('nimporte')).rejects.toThrow(/Commandes/)
  })
})

describe('alertes', () => {
  const mails: Mail[] = []
  const send = async (mail: Mail): Promise<void> => void mails.push(mail)
  const due = (sender = send) => sendDueAlert(pool, sender, 'https://boite.test')
  beforeEach(() => void mails.splice(0))

  it('regroupe les nouveaux retours sans leur contenu, au plus une fois par quart d’heure', async () => {
    const { label, token } = await register()
    expect(await due()).toBe(false)
    await put(token, randomUUID()).expect(200)
    expect(await due()).toBe(true)
    expect(mails[0]).toEqual({
      subject: `TimePick : 1 nouveau problème, installation ${label}`,
      text: `1 nouveau problème, installation ${label}\n\nLire : https://boite.test/\n`,
    })
    await put(token, randomUUID()).expect(200)
    await put(token, randomUUID(), body({ type: 'idea' })).expect(200)
    expect(await due()).toBe(false)
    await pool.query(`UPDATE settings SET last_alert_at = now() - interval '16 minutes'`)
    expect(await due()).toBe(true)
    expect(mails[1].subject).toBe('TimePick : 2 nouveaux retours')
    expect(JSON.stringify(mails)).not.toContain('bouton')
    await pool.query('UPDATE settings SET last_alert_at = NULL')
    expect(await due()).toBe(false)
  })

  it('échec d’envoi : l’alerte reste due, le retour reste rangé, /status finit par le dire', async () => {
    const status = async () => (await request(app).get('/status').set('X-Forwarded-For', newIp())).status
    const { token } = await register()
    await put(token, randomUUID()).expect(200)
    await expect(due(() => Promise.reject(new Error('SMTP')))).rejects.toThrow('SMTP')
    expect(await stored()).toHaveLength(1)
    expect(await status()).toBe(200)
    await pool.query(`UPDATE messages SET created_at = now() - interval '61 minutes'`)
    expect(await status()).toBe(503)
    await request(app).get('/health').expect(200)
    // Le serveur d'e-mail n'est pas sollicité à chaque minute.
    expect(await due()).toBe(false)
    await pool.query(`UPDATE settings SET last_alert_at = now() - interval '16 minutes'`)
    expect(await due()).toBe(true)
    expect(await status()).toBe(200)
  })

  it('un envoi lent ne retient ni effacement, ni dépôt, ni alerte suivante', async () => {
    const { token } = await register()
    const id = randomUUID()
    await put(token, id).expect(200)
    let finish!: () => void
    let started!: () => void
    const sending = new Promise<void>((resolve) => (started = resolve))
    const slow = due(() => {
      started()
      return new Promise<void>((resolve) => (finish = resolve))
    })
    await sending
    await del(token, id).expect(204)
    await put(token, randomUUID()).expect(200)
    finish()
    expect(await slow).toBe(true)
    // Arrivé pendant l'envoi : annoncé par l'alerte suivante.
    await pool.query('UPDATE settings SET last_alert_at = NULL')
    expect(await due()).toBe(true)
  })

  it('deux conteneurs : une seule alerte', async () => {
    const { token } = await register()
    await put(token, randomUUID()).expect(200)
    expect((await Promise.all([due(), due()])).filter(Boolean)).toHaveLength(1)
    expect(mails).toHaveLength(1)
  })

  it('accorde les pluriels', () => {
    expect(buildAlert([{ label: 'demo', type: 'idea', count: 2 }], 'https://x').subject).toBe(
      'TimePick : 2 nouvelles idées, installation demo',
    )
  })
})

describe('page de lecture', () => {
  const get = (path: string, cookie = '', target = app) =>
    request(target).get(path).set('X-Forwarded-For', newIp()).set('Accept', 'text/html').set('Cookie', cookie)
  const post = (path: string, form: Record<string, string> = {}, cookie = '', { ip = newIp(), site = 'same-origin' } = {}) =>
    request(app)
      .post(path)
      .type('form')
      .set({ 'X-Forwarded-For': ip, Accept: 'text/html', 'Sec-Fetch-Site': site, Cookie: cookie })
      .send(form)
  const login = async (next = '/') => {
    const res = await post('/login', { password, next }).expect(303)
    return { cookie: res.get('Set-Cookie')![0].split(';')[0], location: res.get('Location') }
  }
  const deposit = async (message: string) => {
    const { label, token } = await register()
    const res = await put(token, randomUUID(), body({ message })).expect(200)
    return { label, token, number: res.body.data.issueNumber as number }
  }

  it('sans session, rien du message n’est lisible et rien ne s’efface', async () => {
    const { number } = await deposit('message privé')
    const faux = `__Host-session=${'a'.repeat(43)}`
    for (const path of ['/', `/messages/${number}`, `/messages/${number}/traite`]) {
      for (const cookie of ['', faux]) {
        const res = await get(path, cookie).expect(401)
        expect(res.text).toContain('Mot de passe')
        expect(res.text).not.toContain('privé')
      }
    }
    await post(`/messages/${number}/traite`).expect(303)
    expect(await stored()).toHaveLength(1)
  })

  it('refuse un mauvais mot de passe, puis bloque l’adresse après dix essais', async () => {
    const ip = newIp()
    for (let i = 0; i < 10; i++) await post('/login', { password: 'faux' }, '', { ip }).expect(401)
    const res = await post('/login', { password }, '', { ip }).expect(429)
    expect(res.text).toContain('Trop de requêtes')
    await login()
  })

  it('cookie protégé, retour à la page demandée, jamais vers un autre site', async () => {
    const res = await post('/login', { password }).expect(303)
    expect(res.get('Set-Cookie')![0]).toMatch(/^__Host-session=[\w-]{43}; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax$/)
    expect((await login('/messages/12')).location).toBe('/messages/12')
    expect((await login('//evil.test')).location).toBe('/')
    expect((await login('https://evil.test/messages/1')).location).toBe('/')
  })

  it('affiche le message sans l’interpréter, et ses informations techniques', async () => {
    const { label, number } = await deposit('<script>alert(1)</script> "a" & b')
    const { cookie } = await login()
    const list = await get('/', cookie).expect(200)
    const page = await get(`/messages/${number}`, cookie).expect(200)
    for (const res of [list, page]) {
      expect(res.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &quot;a&quot; &amp; b')
      expect(res.text).not.toContain('<script')
      expect(res.text).toContain(label)
      expect(res.get('Content-Security-Policy')).toContain("default-src 'none'")
      expect(res.get('Cache-Control')).toBe('no-store')
      expect(res.get('X-Robots-Tag')).toContain('noindex')
    }
    expect(page.text).toContain('390 × 800')
  })

  it('« Traité » efface après confirmation, et l’installation garde son numéro', async () => {
    const { token } = await register()
    const id = randomUUID()
    const number = (await put(token, id).expect(200)).body.data.issueNumber
    const { cookie } = await login()
    await get(`/messages/${number}/traite`, cookie).expect(200)
    expect(await stored()).toHaveLength(1)
    await post(`/messages/${number}/traite`, {}, cookie, { site: 'cross-site' }).expect(403)
    expect(await stored()).toHaveLength(1)
    await post(`/messages/${number}/traite`, {}, cookie).expect(303)
    expect(await stored()).toEqual([])
    await get(`/messages/${number}`, cookie).expect(404)
    expect((await put(token, id).expect(200)).body.data.issueNumber).toBe(number)
    expect(await stored()).toEqual([])
  })

  it('la déconnexion et l’échéance ferment la session', async () => {
    const [a, b] = [await login(), await login()]
    await post('/logout', {}, a.cookie).expect(303)
    await get('/', a.cookie).expect(401)
    await get('/', b.cookie).expect(200)
    await pool.query(`UPDATE sessions SET expires_at = now() - interval '1 second'`)
    await get('/', b.cookie).expect(401)
  })

  it('un nouveau mot de passe ferme les sessions ouvertes', async () => {
    const { cookie } = await login()
    const { hash } = await generatePassword()
    await get('/', cookie, createApp({ pool, glitchtipDsn: null, passwordHash: hash })).expect(401)
    await get('/', cookie).expect(200)
  })

  it('page d’information lisible sans mot de passe', async () => {
    const res = await get('/confidentialite').expect(200)
    expect(res.text).toContain('Jensen Siu')
    expect(res.text).toContain('12 mois')
  })
})

describe('réglages', () => {
  const env = () => ({
    DATABASE_URL: 'postgresql://x',
    PUBLIC_URL: 'https://boite.test',
    ADMIN_PASSWORD_HASH: passwordHash,
    SMTP_URL: 'smtps://u:p@smtp.test:465',
    ALERT_FROM: 'a@boite.test',
    ALERT_TO: 'b@boite.test',
  })

  it('complets : acceptés', () => {
    expect(readConfig(env())).toMatchObject({ port: 3000, publicUrl: 'https://boite.test', glitchtipDsn: null })
    expect(readConfig({ ...env(), GLITCHTIP_DSN }).glitchtipDsn).toBe(GLITCHTIP_DSN)
    expect(() => readConfig({ ...env(), PUBLIC_URL: 'http://boite.test' })).toThrow(ConfigError)
    expect(() => readConfig({ ...env(), GLITCHTIP_DSN: 'http://valeur-fausse' })).toThrow(/^GLITCHTIP_DSN invalide(?!.*valeur)/)
  })

  it.each(['DATABASE_URL', 'PUBLIC_URL', 'ADMIN_PASSWORD_HASH', 'SMTP_URL', 'ALERT_FROM', 'ALERT_TO'])(
    '%s manquant ou invalide : refus sans citer la valeur',
    (name) => {
      expect(() => readConfig({ ...env(), [name]: ' ' })).toThrow(new RegExp(name))
      if (name === 'DATABASE_URL') return
      const attempt = () => readConfig({ ...env(), [name]: 'valeur-fausse' })
      expect(attempt).toThrow(ConfigError)
      expect(attempt).not.toThrow(/valeur-fausse/)
    },
  )
})
