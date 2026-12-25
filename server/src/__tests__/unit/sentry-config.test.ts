import express from 'express'
import request from 'supertest'
import type { Request, Response } from 'express'
import {
  SENTRY_DATA_COLLECTION,
  SentryConfigError,
  beforeBreadcrumb,
  beforeSend,
  hashUserId,
  readSentryEnv,
  resolveRelease,
} from '../../config/sentry'
import { mountTelemetry } from '../../routes/telemetry.routes'
import { getPublicConfigHandler } from '../../controllers/public-config.controller'

describe('Sentry — épuration des événements', () => {
  it('retire la query string (token magique) de request.url et des breadcrumbs', () => {
    const event = beforeSend({
      request: {
        url: 'https://demo.timepick.app/login?token=SECRET123',
        query_string: 'token=SECRET123',
        headers: { cookie: 'a=b' },
      },
      breadcrumbs: [
        { category: 'navigation', data: { from: '/admin?email=tiers@example.org', to: '/login?token=SECRET123' } },
        { category: 'http', data: { url: '/api/admin/users/validate-email?email=tiers@example.org', method: 'GET' } },
      ],
    })
    expect(event.request?.url).toBe('https://demo.timepick.app/login')
    expect(event.request).not.toHaveProperty('query_string')
    expect(event.request).not.toHaveProperty('headers')
    expect(event.breadcrumbs?.[0].data).toEqual({ from: '/admin', to: '/login' })
    expect(event.breadcrumbs?.[1].data).toEqual({ url: '/api/admin/users/validate-email', method: 'GET' })
    expect(JSON.stringify(event)).not.toMatch(/SECRET123|tiers@example/)
  })

  it('beforeBreadcrumb retire query string et fragment', () => {
    const crumb = beforeBreadcrumb({ category: 'fetch', data: { url: 'https://x.test/a?email=u@v.fr#frag' } })
    expect(crumb.data?.url).toBe('https://x.test/a')
  })

  it('masque les e-mails dans les messages d’exception', () => {
    const event = beforeSend({ exception: { values: [{ value: 'duplicate key (email)=(jean@ecole.fr)' }] } })
    expect(event.exception?.values?.[0].value).not.toContain('jean@ecole.fr')
  })
})

describe('Sentry — dataCollection', () => {
  it('coupe toutes les catégories', () => {
    const c = SENTRY_DATA_COLLECTION
    expect(c.userInfo).toBe(false)
    expect(c.cookies).toBe(false)
    expect(c.httpHeaders).toBe(false)
    expect(c.httpBodies).toEqual([])
    expect(c.urlQueryParams).toBe(false)
    expect(c.databaseQueryData).toBe(false)
    expect(c.queues).toBe(false)
    expect(c.stackFrameVariables).toBe(false)
    expect(c.graphQL).toEqual({ document: false, variables: false })
    expect(c.genAI).toEqual({ inputs: false, outputs: false })
    expect(c.mcp).toEqual({ inputs: false, outputs: false })
    expect(c.frameContextLines).toBe(0)
  })
})

describe('Sentry — configuration d’environnement', () => {
  it('sans variable : tout est inactif', () => {
    expect(readSentryEnv({})).toEqual({ dsn: undefined, clientDsn: undefined })
  })

  it('DSN client sans DSN serveur : échec nommant la variable manquante', () => {
    expect(() => readSentryEnv({ SENTRY_DSN_CLIENT: 'https://k@e.test/2' })).toThrow(SentryConfigError)
    expect(() => readSentryEnv({ SENTRY_DSN_CLIENT: 'https://k@e.test/2' })).toThrow(/SENTRY_DSN\b/)
  })

  it('release : APP_VERSION sans préfixe v', () => {
    expect(resolveRelease({ APP_VERSION: 'v1.2.3' })).toBe('timepick@1.2.3')
  })

  it('identité : HMAC stable, différent de l’id, 64 hex', () => {
    const a = hashUserId('user-1')
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(a).toBe(hashUserId('user-1'))
    expect(a).not.toBe(hashUserId('user-2'))
  })
})

describe('Sentry — tunnel et config publique', () => {
  it('exploitant qui ne suit que le serveur : route absente (404)', async () => {
    const app = express()
    mountTelemetry(app, { SENTRY_DSN: 'https://k@e.test/1' })
    await request(app).post('/api/telemetry').send('x').expect(404)
  })

  it('tunnel monté avec DSN client ; enveloppe d’un autre DSN refusée', async () => {
    const app = express()
    mountTelemetry(app, { SENTRY_DSN: 'https://k@e.test/1', SENTRY_DSN_CLIENT: 'https://k@e.test/2' })
    const res = await request(app)
      .post('/api/telemetry')
      .set('content-type', 'text/plain')
      .send('{"dsn":"https://evil@other.test/9"}\n{"type":"event"}\n{}')
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).not.toBe(404)
  })

  it.each([
    ['suivi de l’exploitant', { SENTRY_DSN: 'https://k@e.test/1', SENTRY_DSN_CLIENT: 'https://k@e.test/2' }],
    ['relais vers l’équipe TimePick', {}],
  ])('tunnel, %s : corps au-delà du plafond ⇒ 413', async (_label, env) => {
    const app = express()
    mountTelemetry(app, env)
    await request(app).post('/api/telemetry').set('content-type', 'text/plain').send('x'.repeat(200 * 1024)).expect(413)
  })

  async function callConfig(): Promise<unknown> {
    let body: unknown
    await getPublicConfigHandler({} as Request, { json: (b: unknown) => { body = b } } as unknown as Response)
    return body
  }

  it('config publique : DSN client seulement s’il est configuré', async () => {
    const saved = { ...process.env }
    try {
      delete process.env.SENTRY_DSN
      delete process.env.SENTRY_DSN_CLIENT
      expect(await callConfig()).toEqual({ data: { sentryDsn: null, errorTracking: 'off', errorCopies: false, feedbackForwarding: 'off' } })
      process.env.SENTRY_DSN = 'https://k@e.test/1'
      process.env.SENTRY_DSN_CLIENT = 'https://k@e.test/2'
      expect(await callConfig()).toEqual({
        data: { sentryDsn: 'https://k@e.test/2', errorTracking: 'operator', errorCopies: false, feedbackForwarding: 'off' },
      })
    } finally {
      process.env = saved
    }
  })
})
