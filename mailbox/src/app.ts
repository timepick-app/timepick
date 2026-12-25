import express, { type NextFunction, type Request, type Response } from 'express'
import { rateLimit } from 'express-rate-limit'
import helmet from 'helmet'
import { z } from 'zod'
import type { Pool } from 'pg'
import { alertsAreLate } from './alerts'
import { deliver, erase } from './deliveries'
import { errorReportSchema, reportError } from './errorReports'
import { HttpError, rateLimited } from './errors'
import { findByToken, register, type Installation } from './installations'
import { inboxRouter } from './inbox'
import { errorPage } from './pages'
import { payloadSchema } from './payload'

const BODY_LIMIT = '64kb'
const ERROR_BODY_LIMIT = '128kb'

export interface Services {
  pool: Pool
  glitchtipDsn: string | null
  /** Hachage du mot de passe de la page de lecture. */
  passwordHash: string
}

function perIp(windowMs: number, limit: number) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: false,
    legacyHeaders: false,
    // Pas de `skipFailedRequests` : il rembourse aussi une connexion coupée avant la réponse, donc une inscription réussie.
    handler: (req, _res, next) => {
      const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime
      next(rateLimited('Trop de requêtes', resetTime ? (resetTime.getTime() - Date.now()) / 1000 : windowMs / 1000))
    },
  })
}

function feedbackIdOf(req: Request): string {
  const parsed = z.uuid().safeParse(req.params.feedbackId)
  if (!parsed.success) throw new HttpError(400, 'INVALID_PAYLOAD', 'Identifiant de retour invalide')
  return parsed.data
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body)
  if (parsed.success) return parsed.data
  const paths = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.') || 'corps'))]
  throw new HttpError(400, 'INVALID_PAYLOAD', `Champs invalides : ${paths.join(', ')}`)
}

function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error
  // Erreurs de lecture du corps (`body-parser`) : elles citent le contenu reçu, jamais journalisées.
  const status = (error as { status?: unknown } | null)?.status
  if (status === 413) return new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Message trop volumineux')
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return new HttpError(400, 'INVALID_PAYLOAD', 'Requête illisible')
  }
  console.error('[mailbox] Erreur interne :', error instanceof Error ? error.message : 'inconnue')
  return new HttpError(500, 'INTERNAL_ERROR', 'Erreur interne')
}

export function createApp(services: Services): express.Express {
  const { pool } = services
  const app = express()
  // Un seul proxy devant le service : l'IP du client est la dernière de X-Forwarded-For.
  app.set('trust proxy', 1)
  app.use(helmet())

  const authenticate = async (req: Request, res: Response, next: NextFunction) => {
    const token = /^Bearer (\S+)$/i.exec(req.get('authorization') ?? '')?.[1]
    const installation = token ? await findByToken(pool, token) : null
    if (!installation) throw new HttpError(401, 'UNKNOWN_TOKEN', 'Laissez-passer inconnu')
    res.locals.installation = installation
    next()
  }
  const refuseBlocked = (_req: Request, res: Response, next: NextFunction) => {
    if ((res.locals.installation as Installation).blocked) {
      throw new HttpError(403, 'INSTALLATION_BLOCKED', 'Cette installation est bloquée')
    }
    next()
  }

  // Avant le plafond commun par IP, avec le sien : une salve d'erreurs ne bloque ni retour ni effacement.
  app.post(
    '/v1/errors',
    perIp(60_000, 60),
    authenticate,
    refuseBlocked,
    express.json({ limit: ERROR_BODY_LIMIT }),
    async (req, res) => {
      const report = parseBody(errorReportSchema, req.body)
      await reportError(services, res.locals.installation as Installation, report)
      res.status(202).json({ data: { accepted: true } })
    },
  )

  app.use(perIp(60_000, 60))

  app.get('/health', async (_req, res) => {
    await pool.query('SELECT 1')
    res.json({ status: 'ok' })
  })
  // Surveillance, à part de `/health` : l'hébergeur ne doit pas retirer un conteneur sain.
  app.get('/status', async (_req, res) => {
    const late = await alertsAreLate(pool)
    res.status(late ? 503 : 200).json({ alerts: late ? 'late' : 'ok' })
  })

  app.post('/v1/installations', perIp(24 * 3600_000, 5), async (_req, res) => {
    res.status(201).json({ data: await register(pool) })
  })

  // Corps lu après l'authentification : un inconnu n'en fait lire aucun.
  app.put(
    '/v1/feedback/:feedbackId',
    authenticate,
    refuseBlocked,
    express.json({ limit: BODY_LIMIT }),
    async (req, res) => {
      const feedbackId = feedbackIdOf(req)
      const payload = parseBody(payloadSchema, req.body)
      // Nom de champ figé par `/v1` : numéro du retour dans cette boîte.
      const issueNumber = await deliver(pool, res.locals.installation as Installation, feedbackId, payload)
      res.json({ data: { issueNumber } })
    },
  )

  // Sans `refuseBlocked` : une installation bloquée peut toujours faire effacer.
  app.delete('/v1/feedback/:feedbackId', authenticate, async (req, res) => {
    await erase(pool, res.locals.installation as Installation, feedbackIdOf(req))
    res.status(204).end()
  })

  app.use(inboxRouter(services, perIp(15 * 60_000, 10)))

  app.use((req) => {
    throw /^\/v(?!1(\/|$))\d+(\/|$)/.test(req.path)
      ? new HttpError(404, 'UNSUPPORTED_VERSION', 'Version non prise en charge')
      : new HttpError(404, 'NOT_FOUND', 'Adresse inconnue')
  })

  app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error)
    const { status, code, message, retryAfter } = toHttpError(error)
    if (retryAfter !== undefined) res.set('Retry-After', String(retryAfter))
    // `/v1` répond toujours en JSON ; un navigateur lit une page.
    if (!req.path.startsWith('/v') && req.accepts(['json', 'html']) === 'html') {
      res.status(status).send(errorPage(message))
      return
    }
    res.status(status).json({ error: { code, message } })
  })

  return app
}
