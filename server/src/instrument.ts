/**
 * Instrumentation Sentry — importé juste après `./bootstrap-env` (dotenv d'abord)
 * et avant `./app` (instrumentation d'Express ensuite). Sans `SENTRY_DSN`, le SDK
 * n'est jamais initialisé.
 */
import * as Sentry from '@sentry/node'
import {
  SENTRY_DATA_COLLECTION,
  beforeBreadcrumb,
  beforeSend,
  readSentryEnv,
  resolveRelease,
} from './config/sentry'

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
}
