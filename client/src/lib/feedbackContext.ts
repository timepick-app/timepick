import { lastEventId } from '@sentry/react'
import { recentErrors, withoutQuery, type RecentError } from './recentErrors'

/** Contexte technique joint au signalement : liste fermée de `POST /api/me/feedback`. */
export interface FeedbackContext {
  appVersion: string
  path: string
  eventId: string | null
  viewport: { width: number; height: number }
  userAgent: string
  language: string
  timeZone: string
  clientTime: string
  sentryEventId: string | null
  recentErrors: RecentError[]
}

/** Même forme que l'UUID accepté par le serveur : un autre segment n'est pas joint. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const EVENT_SEGMENT = /\/events?\/([^/]+)/
const SENTRY_EVENT_ID = /^[0-9a-f]{32}$/
const USER_AGENT_MAX = 512

/** Instant local avec son décalage (`2026-12-18T10:00:00+01:00`) : l'heure lue par l'utilisateur. */
function localInstant(date: Date): string {
  const offset = -date.getTimezoneOffset()
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0')
  const local = new Date(date.getTime() + offset * 60_000).toISOString().slice(0, 19)
  return `${local}${offset >= 0 ? '+' : '-'}${pad(offset / 60)}:${pad(offset % 60)}`
}

/**
 * Contexte relevé au moment de l'envoi. Le rôle n'en fait pas partie : le
 * serveur le lit dans la session. Chemin sans query string ni fragment.
 */
export function buildFeedbackContext(): FeedbackContext {
  const path = withoutQuery(window.location.pathname)
  const segment = EVENT_SEGMENT.exec(path)?.[1]
  const sentryEventId = lastEventId()
  return {
    appVersion: __APP_VERSION__,
    path,
    eventId: segment && UUID.test(segment) ? segment : null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    userAgent: navigator.userAgent.slice(0, USER_AGENT_MAX),
    language: navigator.language,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    clientTime: localInstant(new Date()),
    sentryEventId: sentryEventId && SENTRY_EVENT_ID.test(sentryEventId) ? sentryEventId : null,
    recentErrors: recentErrors(),
  }
}
