import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express'
import helmet from 'helmet'
import type { Pool } from 'pg'
import { checkPassword, closeSession, isSessionOpen, openSession, SESSION_SECONDS } from './auth'
import { discardMessage, findMessage, listMessages } from './deliveries'
import { HttpError } from './errors'
import { confirmPage, gonePage, listPage, loginPage, messagePage, privacyPage, STYLE } from './pages'

/** Page de lecture des retours, protégée par mot de passe, et page d'information publique. */

const LIST_LIMIT = 200
/** `__Host-` : cookie refusé par le navigateur s'il n'est pas `Secure`, sur ce seul hôte. */
const COOKIE = '__Host-session'
const PAGES = ['/', '/login', '/logout', '/messages/:number', '/messages/:number/traite', '/confidentialite']

const sessionToken = (req: Request) =>
  new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{43})(?:;|$)`).exec(req.get('cookie') ?? '')?.[1]

/** Page à rouvrir après la connexion ; toute autre adresse est ramenée à la liste. */
const safeNext = (value: unknown) => (typeof value === 'string' && /^\/messages\/\d{1,9}$/.test(value) ? value : '/')

export function inboxRouter(
  { pool, passwordHash }: { pool: Pool; passwordHash: string },
  loginLimit: RequestHandler,
): express.Router {
  const router = express.Router()
  // Gardée par le navigateur : rechargée à chaque page, elle épuiserait le plafond de requêtes.
  router.get('/style.css', (_req, res) => {
    res.type('css').set('Cache-Control', 'public, max-age=3600').send(STYLE)
  })
  router.use(
    PAGES,
    helmet.contentSecurityPolicy({
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        styleSrc: ["'self'"],
        formAction: ["'self'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
      },
    }),
    (_req, res, next) => {
      res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' })
      next()
    },
  )

  /** Formulaire posté par un autre site : refusé. */
  const sameOrigin: RequestHandler = (req, _res, next) => {
    if (req.get('sec-fetch-site') !== 'same-origin') throw new HttpError(403, 'FORBIDDEN', 'Requête refusée')
    next()
  }
  const requireSession = async (req: Request, res: Response, next: NextFunction) => {
    const token = sessionToken(req)
    if (token && (await isSessionOpen(pool, token, passwordHash))) return next()
    if (req.method !== 'GET') return res.redirect(303, '/')
    res.status(401).send(loginPage(safeNext(req.path)))
  }
  const numberOf = (req: Request) => (/^\d{1,9}$/.test(String(req.params.number)) ? Number(req.params.number) : 0)
  const setCookie = (res: Response, value: string, maxAge: number) =>
    res.set('Set-Cookie', `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`)

  router.get('/confidentialite', (_req, res) => {
    res.send(privacyPage())
  })

  router.post(
    '/login',
    sameOrigin,
    loginLimit,
    express.urlencoded({ extended: false, limit: '2kb' }),
    async (req, res) => {
      const next = safeNext(req.body?.next)
      const password = req.body?.password
      if (typeof password !== 'string' || !(await checkPassword(password, passwordHash))) {
        res.status(401).send(loginPage(next, 'Mot de passe incorrect.'))
        return
      }
      setCookie(res, await openSession(pool, passwordHash), SESSION_SECONDS)
      res.redirect(303, next)
    },
  )
  router.post('/logout', sameOrigin, async (req, res) => {
    const token = sessionToken(req)
    if (token) await closeSession(pool, token, passwordHash)
    setCookie(res, '', 0)
    res.redirect(303, '/')
  })

  router.get('/', requireSession, async (_req, res) => {
    res.send(listPage(await listMessages(pool, LIST_LIMIT)))
  })
  router.get('/messages/:number', requireSession, async (req, res) => {
    const row = await findMessage(pool, numberOf(req))
    res.status(row ? 200 : 404).send(row ? messagePage(row) : gonePage())
  })
  router.get('/messages/:number/traite', requireSession, async (req, res) => {
    const row = await findMessage(pool, numberOf(req))
    res.status(row ? 200 : 404).send(row ? confirmPage(row) : gonePage())
  })
  router.post('/messages/:number/traite', sameOrigin, requireSession, async (req, res) => {
    await discardMessage(pool, numberOf(req))
    res.redirect(303, '/')
  })
  return router
}
