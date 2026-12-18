import { ERROR_CODES } from '@timepick/shared'
import { handleTunnelRequest } from '@sentry/node'
import { Router, type Express, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import { readSentryEnv } from '../config/sentry'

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

/**
 * Monte le tunnel AVANT `express.json()` (le SDK lit le corps brut). Actif
 * seulement si `SENTRY_DSN_CLIENT` est défini ; sinon la route n'existe pas (404).
 * Retourne `true` si montée.
 */
export function mountTelemetry(app: Express, env: NodeJS.ProcessEnv = process.env): boolean {
  const { clientDsn } = readSentryEnv(env)
  if (!clientDsn) return false
  app.use('/api/telemetry', createTelemetryRouter(clientDsn))
  return true
}
