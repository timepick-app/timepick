/**
 * Instrumentation Sentry — importé juste après `./bootstrap-env` (dotenv d'abord)
 * et avant `./app` (instrumentation d'Express ensuite).
 *
 * Avec `SENTRY_DSN` : envoi au suivi de l'exploitant. Sans : relais vers
 * l'équipe TimePick, selon l'accord de l'administrateur (`sentryRelay.ts`).
 */
import * as Sentry from '@sentry/node'
import { getMailboxUrl } from './config/mailbox'
import {
  SENTRY_DATA_COLLECTION,
  beforeBreadcrumb,
  beforeSend,
  readSentryEnv,
  resolveRelease,
} from './config/sentry'
import { relayOptions } from './config/sentryRelay'

const { dsn } = readSentryEnv()

if (dsn) {
  Sentry.init({
    dsn,
    release: resolveRelease(),
    environment: process.env.NODE_ENV,
    dataCollection: SENTRY_DATA_COLLECTION,
    // Pas de tracing : ni `tracesSampleRate`, ni profilage.
    integrations: (defaults) => defaults.filter((i) => i.name !== 'Console'),
    beforeSend,
    beforeBreadcrumb,
  })
} else if (getMailboxUrl()) {
  Sentry.init(relayOptions())
}
