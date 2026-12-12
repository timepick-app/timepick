import { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { ERROR_CODES } from '@timepick/shared'
import { query } from '../db'
import { isSessionTokenClaims } from '../services/auth.service'

const JWT_SECRET = process.env.JWT_SECRET!
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is required in production')
}


/**
 * Middleware pour vérifier que l'utilisateur est authentifié
 * Ne vérifie PAS le rôle - seulement la validité du token
 */
export const requireAuth = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization

  // Les réponses de ce middleware portent `SESSION_INVALID` (jeton absent,
  // expiré, illisible) ou `SESSION_REVOKED` (session fermée côté serveur),
  // volontairement hors liste blanche : leurs messages sont des phrases de
  // journal, et l'utilisateur doit lire la phrase de l'appelant, qui lui dit ce
  // qu'il advient de son travail. Le code ne choisit que le motif de la page de
  // connexion. Voir le commentaire des codes dans le contrat partagé.
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: "Token d'authentification requis", code: ERROR_CODES.SESSION_INVALID })
    return
  }

  const token = authHeader.split(' ')[1]

  try {
    const decoded: unknown = jwt.verify(token, JWT_SECRET)

    // AD-9 : seul un jeton de SESSION ouvre une route — un lien magique (même
    // inutilisé) présenté en Bearer est refusé.
    if (!isSessionTokenClaims(decoded)) {
      res.status(401).json({ error: "Jeton qui n'est pas une session", code: ERROR_CODES.SESSION_INVALID })
      return
    }

    // Verify the user still exists in database
    const result = await query(
      'SELECT id, role, token_version FROM users WHERE id = $1',
      [decoded.userId]
    )

    if (result.rows.length === 0) {
      res.status(401).json({ error: 'Utilisateur non trouvé', code: ERROR_CODES.SESSION_REVOKED })
      return
    }

    // F-085 : un token dont la version ne correspond plus à users.token_version a été
    // révoqué (logout, cf. POST /api/auth/logout) — rejeté même si signature/exp valides.
    if ((decoded.tv ?? 0) !== result.rows[0].token_version) {
      res.status(401).json({ error: 'Session révoquée', code: ERROR_CODES.SESSION_REVOKED })
      return
    }

    // Add user info to request for downstream handlers
    req.user = { userId: decoded.userId, role: result.rows[0].role, tokenVersion: decoded.tv ?? 0, sessionStartedAt: decoded.sat }
    next()
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: 'Token expiré', code: ERROR_CODES.SESSION_INVALID })
      return
    }
    if (err instanceof jwt.JsonWebTokenError) {
      res.status(401).json({ error: 'Token invalide', code: ERROR_CODES.SESSION_INVALID })
      return
    }
    res.status(401).json({ error: 'Token invalide ou expiré', code: ERROR_CODES.SESSION_INVALID })
  }
}

/**
 * Middleware d'authentification optionnelle
 * Tente de décoder le token et définir req.user, mais ne bloque pas si pas de token
 * Utile pour les routes publiques qui ont un comportement différent selon l'auth
 */
export const optionalAuth = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization

  // Pas de header Authorization = pas d'utilisateur, continuer
  if (!authHeader?.startsWith('Bearer ')) {
    next()
    return
  }

  const token = authHeader.split(' ')[1]

  try {
    const decoded: unknown = jwt.verify(token, JWT_SECRET)
    // Lien magique ou jeton étranger : mode anonyme (AD-9).
    if (!isSessionTokenClaims(decoded)) {
      next()
      return
    }

    // Verify the user still exists in database
    const result = await query(
      'SELECT id, role, token_version FROM users WHERE id = $1',
      [decoded.userId]
    )

    // F-085 : version révoquée (logout) → traité comme anonyme, comme un token invalide.
    if (result.rows.length > 0 && (decoded.tv ?? 0) === result.rows[0].token_version) {
      // Add user info to request for downstream handlers
      req.user = { userId: decoded.userId, role: result.rows[0].role, tokenVersion: decoded.tv ?? 0, sessionStartedAt: decoded.sat }
    }
    // Si utilisateur non trouvé ou session révoquée, on continue sans req.user (mode anonyme)
  } catch (err) {
    // Token invalide ou expiré = mode anonyme, on continue sans erreur
    // Le client recevra un 200 avec canReserve: false
  }

  next()
}
