import { errorReportSchema } from '../../../../mailbox/src/errorReports'
import { payloadSchema } from '../../../../mailbox/src/payload'
import { getMailboxUrl } from '../../config/mailbox'
import { buildErrorReport } from '../../services/error-report.service'
import { buildMailboxPayload } from '../../services/feedback-forward.service'
import { feedbackInputSchema } from '../../validators/feedback.validator'

/**
 * Contrat avec la boîte aux lettres : le message construit ici passe son schéma
 * `/v1`, et en ressort identique — ce schéma tronque en silence.
 */
describe('Message transmis ⇄ schéma /v1 de la boîte aux lettres', () => {
  const instant = '2026-12-23T10:00:00+01:00'
  const context = {
    appVersion: 'v'.repeat(32),
    path: '/é'.repeat(256),
    eventId: '1b4e28ba-2fa1-11d2-883f-0016d3cca427',
    viewport: { width: 100_000, height: 100_000 },
    userAgent: 'é'.repeat(900),
    language: 'f'.repeat(35),
    timeZone: 'E'.repeat(64),
    clientTime: instant,
    sentryEventId: 'a'.repeat(32),
    recentErrors: [
      ...Array.from({ length: 5 }, () => ({ kind: 'react', message: 'é'.repeat(900), at: instant })),
      ...Array.from({ length: 5 }, () => ({
        kind: 'api',
        method: 'M'.repeat(10),
        url: `/${'é'.repeat(900)}?token=secret`,
        status: null,
        code: 'C'.repeat(64),
        at: instant,
      })),
    ],
  }

  it.each([
    ['taille maximale', 'bug', 'é"\\\n'.repeat(1249) + 'fin', context],
    [
      'contexte minimal',
      'idea',
      'Une idée',
      {
        appVersion: '0.45.0',
        path: '/me',
        viewport: { width: 390, height: 844 },
        userAgent: '',
        language: 'fr',
        timeZone: 'Europe/Paris',
        clientTime: instant,
        recentErrors: [],
      },
    ],
  ])('%s : accepté, inchangé, sous 64 Ko', (_label, type, message, ctx) => {
    const input = feedbackInputSchema.parse({ type, message, context: ctx })
    const payload = buildMailboxPayload({
      type: input.type,
      message: input.message,
      context: { ...input.context, role: 'admin' },
      created_at: new Date(),
    })
    const sent = JSON.parse(JSON.stringify(payload))
    expect(payloadSchema.parse(sent)).toEqual(sent)
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThan(64 * 1024)
  })
})

describe('Erreur transmise ⇄ schéma de la boîte aux lettres', () => {
  it('ne garde que les champs admis, sans query string, e-mail ni identité', () => {
    const event = {
      event_id: 'a'.repeat(32),
      timestamp: 1766570000.5,
      level: 'error',
      release: 'timepick@0.48.0',
      environment: 'production',
      transaction: 'GET /api/events/:id',
      request: { url: 'https://asso.test/login?token=secret', headers: { Cookie: 'secret' } },
      exception: {
        values: [
          {
            type: 'Error',
            value: 'Doublon pour secret@asso.test',
            mechanism: { type: 'generic', handled: true, data: { a: 'secret' } },
            thread_id: 'secret',
            stacktrace: {
              frames: [
                { filename: '/app/a.js?secret', function: 'f', lineno: 1, colno: 2, in_app: true, vars: { nom: 'secret' }, context_line: 'secret' },
              ],
            },
          },
        ],
      },
      user: { id: 'secret' },
      server_name: 'secret',
      breadcrumbs: [{ message: 'button[aria-label="secret"]' }],
      contexts: { a: { b: 'secret' } },
      tags: { a: 'secret' },
      extra: { a: 'secret' },
    }
    const sent = JSON.parse(JSON.stringify(buildErrorReport('server', event)))
    expect(errorReportSchema.parse(sent)).toEqual(sent)
    expect(JSON.stringify(sent)).not.toContain('secret')
    expect(sent.event).toMatchObject({ transaction: 'GET /api/events/:id', request: { url: 'https://asso.test/login' } })
  })

  it.each([
    ['texte', 'texte'],
    ['sans identifiant', { message: 'x' }],
    ['message non textuel', { event_id: 'a'.repeat(32), message: 5 }],
    ['exceptions non listées', { event_id: 'a'.repeat(32), exception: { values: 5 } }],
    ['exception nulle', { event_id: 'a'.repeat(32), exception: { values: [null] } }],
  ])('événement mal formé (%s) : abandonné, sans lever', (_label, event) => {
    expect(buildErrorReport('browser', event)).toBeNull()
  })
})

describe('Adresse de la boîte aux lettres', () => {
  it.each([
    ['production, MAILBOX_URL ignorée', { NODE_ENV: 'production', MAILBOX_URL: 'http://ailleurs' }, 'https://retours.timepick.app'],
    ['développement sans réglage : aucun envoi', {}, null],
    ['test avec boîte simulée', { NODE_ENV: 'test', MAILBOX_URL: 'http://127.0.0.1:4000/' }, 'http://127.0.0.1:4000'],
  ])('%s', (_label, env, expected) => {
    expect(getMailboxUrl(env as NodeJS.ProcessEnv)).toBe(expected)
  })
})
