import { afterEach, describe, expect, it, vi } from 'vitest'

const sentry = vi.hoisted(() => ({ lastEventId: undefined as string | undefined }))
vi.mock('@sentry/react', () => ({ lastEventId: () => sentry.lastEventId }))

import { buildFeedbackContext } from '../feedbackContext'

/** Clés acceptées par `POST /api/me/feedback` (`z.strictObject` du serveur) : une de plus ou de moins refuse tout signalement. */
const SERVER_KEYS = [
  'appVersion',
  'clientTime',
  'eventId',
  'language',
  'path',
  'recentErrors',
  'sentryEventId',
  'timeZone',
  'userAgent',
  'viewport',
]
/** Format exigé par `z.iso.datetime({ offset: true })`, sans millisecondes. */
const LOCAL_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/

describe('buildFeedbackContext — contrat avec le serveur', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    sentry.lastEventId = undefined
    window.history.pushState({}, '', '/')
  })

  it('porte exactement les clés attendues, aux formats du serveur', () => {
    const context = buildFeedbackContext()

    expect(Object.keys(context).sort()).toEqual(SERVER_KEYS)
    expect(context.clientTime).toMatch(LOCAL_INSTANT)
    expect(Number.isInteger(context.viewport.width) && Number.isInteger(context.viewport.height)).toBe(true)
    expect(context.sentryEventId).toBeNull()
    expect(context.eventId).toBeNull()
    expect(context).not.toHaveProperty('role')
  })

  it.each([
    [-330, '+05:30'],
    [210, '-03:30'],
    [0, '+00:00'],
    [-60, '+01:00'],
  ])('décalage %i min → %s', (offset, suffix) => {
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(offset)

    const { clientTime } = buildFeedbackContext()

    expect(clientTime).toMatch(LOCAL_INSTANT)
    expect(clientTime.endsWith(suffix)).toBe(true)
  })

  it("garde l'heure locale de l'utilisateur avec son décalage", () => {
    vi.useFakeTimers({ now: new Date('2026-12-18T09:00:00Z'), toFake: ['Date'] })
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-60)

    expect(buildFeedbackContext().clientTime).toBe('2026-12-18T10:00:00+01:00')
    vi.useRealTimers()
  })

  it("événement : seulement un UUID valide d'une route d'événement", () => {
    window.history.pushState({}, '', '/admin/events/0b6a1f9e-3c1d-4f2a-9b7e-2d4c6e8f0a1b/edit')
    expect(buildFeedbackContext().eventId).toBe('0b6a1f9e-3c1d-4f2a-9b7e-2d4c6e8f0a1b')

    window.history.pushState({}, '', '/me/events/pas-un-uuid')
    expect(buildFeedbackContext().eventId).toBeNull()
  })

  it('identifiant Sentry joint seulement au format attendu', () => {
    sentry.lastEventId = 'a'.repeat(32)
    expect(buildFeedbackContext().sentryEventId).toBe('a'.repeat(32))

    sentry.lastEventId = 'pas-un-identifiant'
    expect(buildFeedbackContext().sentryEventId).toBeNull()
  })

  it('user agent tronqué à 512 caractères', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('u'.repeat(600))

    expect(buildFeedbackContext().userAgent).toHaveLength(512)
  })
})
