import { ERROR_CODES } from '@timepick/shared'
import { handleTunnelRequest } from '@sentry/node'
import { Router, text, type Express, type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import { readSentryEnv } from '../config/sentry'
import { relayError } from '../services/error-report.service'

/** Une enveloppe d'erreur (sans pièce jointe ni replay) tient largement ici. */
export const TELEMETRY_MAX_BODY_BYTES = 128 * 1024

/**
 * Route anonyme (elle doit recevoir les erreurs de `/login`) : limiteur par IP
 * en mémoire, comme `emergencyLoginLimiter` ; une salve d'erreurs ne doit pas
 * transformer l'instance en relais ouvert vers GlitchTip.
 */
const telemetryLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: ERROR_CODES.RATE_LIMITED },
})

class BodyTooLargeError extends Error {}

/** Corps de la requête plafonné : le SDK le lit en flux, on coupe au-delà du plafond. */
function capBody(req: Request) {
  return {
    method: req.method,
    url: req.url,
    headers: req.headers,
    async *[Symbol.asyncIterator](): AsyncGenerator<Uint8Array | string> {
      let total = 0
      for await (const chunk of req as AsyncIterable<Uint8Array | string>) {
        total += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength
        if (total > TELEMETRY_MAX_BODY_BYTES) throw new BodyTooLargeError()
        yield chunk
      }
    },
  }
}

/**
 * Tunnel same-origin des erreurs du navigateur (`POST /api/telemetry`) : le DSN
 * client n'est joignable que par ce relais, que le SDK serveur transmet à
 * GlitchTip. Seules les enveloppes portant le DSN client déclaré passent.
 */
export function createTelemetryRouter(clientDsn: string): Router {
  const router = Router()
  router.post('/', telemetryLimiter, async (req: Request, res: Response) => {
    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > TELEMETRY_MAX_BODY_BYTES) {
      res.status(413).end()
      return
    }
    try {
      await handleTunnelRequest(capBody(req), res, { allowedDsns: [clientDsn] })
    } catch (error) {
      if (res.headersSent) return
      res.status(error instanceof BodyTooLargeError ? 413 : 502).end()
    }
  })
  return router
}

/** Événements d'une enveloppe du SDK : une ligne d'en-tête, puis des paires en-tête / contenu. */
function eventsOf(envelope: string): unknown[] {
  const lines = envelope.split('\n')
  const events: unknown[] = []
  for (let i = 1; i + 1 < lines.length; i += 2) {
    const header = JSON.parse(lines[i]) as { type?: unknown } | null
    const payload: unknown = JSON.parse(lines[i + 1])
    if (header?.type === 'event') events.push(payload)
  }
  return events
}

/**
 * Sans suivi propre à l'exploitant : les erreurs du navigateur rejoignent celles
 * du serveur, sous le même accord relu à chaque erreur. Réponse identique que
 * l'erreur parte ou non : un onglet ouvert avant un retrait n'affiche rien.
 */
function createRelayRouter(): Router {
  const router = Router()
  router.post(
    '/',
    telemetryLimiter,
    text({ type: () => true, limit: TELEMETRY_MAX_BODY_BYTES }),
    (req: Request, res: Response) => {
      let events: unknown[]
      try {
        events = eventsOf(String(req.body))
      } catch {
        res.status(400).end()
        return
      }
      res.status(202).end()
      for (const event of events) void relayError('browser', event, req.get('user-agent'))
    },
  )
  // Corps trop gros ou illisible : ce n'est pas une erreur de l'application, elle n'est pas rapportée.
  router.use((error: { status?: number }, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error)
    res.status(error.status === 413 ? 413 : 400).end()
  })
  return router
}

/**
 * Monte le tunnel AVANT `express.json()` (il lit le corps brut) : vers le suivi
 * de l'exploitant (`SENTRY_DSN_CLIENT`), ou vers l'équipe TimePick. Avec
 * `SENTRY_DSN` seul, l'exploitant ne suit que le serveur : pas de route (404).
 */
export function mountTelemetry(app: Express, env: NodeJS.ProcessEnv = process.env): void {
  const { dsn, clientDsn } = readSentryEnv(env)
  if (clientDsn) app.use('/api/telemetry', createTelemetryRouter(clientDsn))
  else if (!dsn) app.use('/api/telemetry', createRelayRouter())
}
