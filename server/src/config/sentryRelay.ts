import * as Sentry from '@sentry/node'
import { flushErrorReports, relayError } from '../services/error-report.service'
import { beforeSend, RELAY_DSN, resolveRelease, SENTRY_DATA_COLLECTION } from './sentry'

/**
 * Options du SDK sans suivi propre à l'exploitant : intégrations réduites à la
 * capture, et transport qui demande l'accord de l'administrateur à chaque
 * erreur ; aucun appel réseau tant qu'il n'est pas donné.
 */
export function relayOptions(): Sentry.NodeOptions {
  return {
    dsn: RELAY_DSN,
    release: resolveRelease(),
    environment: process.env.NODE_ENV,
    dataCollection: SENTRY_DATA_COLLECTION,
    sendClientReports: false,
    // Aucun en-tête de suivi sur les requêtes sortantes de l'instance.
    tracePropagationTargets: [],
    defaultIntegrations: false,
    integrations: [
      Sentry.linkedErrorsIntegration(),
      Sentry.onUncaughtExceptionIntegration(),
      // `strict` : un rejet non géré termine toujours le processus, comme sans SDK.
      Sentry.onUnhandledRejectionIntegration({ mode: 'strict' }),
    ],
    beforeSend,
    transport: () => ({
      send: async ([, items]) => {
        for (const [header, payload] of items) {
          if (header.type === 'event') await relayError('server', payload)
        }
        return {}
      },
      flush: (timeout) => flushErrorReports(timeout),
    }),
  }
}
