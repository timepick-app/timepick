import * as Sentry from '@sentry/react'
import { scrubBreadcrumb, scrubEvent } from '@timepick/shared'
import api from '@/services/api'
import { getPublicConfig } from '@/services/public-config.service'

/** Toutes les catégories coupées ; `satisfies` casse le build si le SDK en ajoute une. */
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
} satisfies Sentry.ExhaustiveDataCollection

/** Options d'init du SDK navigateur pour un DSN servi à l'exécution. */
export function buildSentryOptions(dsn: string, apiBaseUrl: string): Sentry.BrowserOptions {
  return {
    dsn,
    release: `timepick@${__APP_VERSION__}`,
    environment: import.meta.env.MODE,
    // Same-origin : les erreurs transitent par le serveur de l'instance (route anonyme).
    tunnel: `${apiBaseUrl.replace(/\/+$/, '')}/telemetry`,
    dataCollection: SENTRY_DATA_COLLECTION,
    // GlitchTip ne gère pas les sessions ni les rapports clients.
    sendClientReports: false,
    // Pas de tracing ni de session replay : ni `tracesSampleRate`, ni intégration replay.
    integrations: (defaults) => defaults.filter((i) => i.name !== 'BrowserSession'),
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  }
}

/**
 * Initialise le suivi d'erreurs une fois le DSN client reçu de l'API. Sans DSN
 * (ou si la config est injoignable) : aucune initialisation, aucun appel réseau
 * vers un tiers. Les erreurs antérieures à la réponse ne sont pas capturées.
 */
export async function initErrorTracking(): Promise<void> {
  try {
    const { sentryDsn } = await getPublicConfig()
    if (!sentryDsn) return
    Sentry.init(buildSentryOptions(sentryDsn, String(api.defaults.baseURL)))
  } catch (error) {
    if (import.meta.env.DEV) console.warn('[errorTracking] init ignorée', error)
  }
}
