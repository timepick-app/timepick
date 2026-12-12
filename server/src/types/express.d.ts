// Extension globale du type Express.Request.user.
//
// Avant la story 1.4, `declare global { namespace Express.Request.user }` était
// dupliqué à l'identique dans `middleware/auth.middleware.ts` et
// `middleware/adminAuth.ts` (shape `{ userId, role }`). D3 (story 1.4) fusionne
// ces deux déclarations ici en une seule source de vérité. Les middlewares
// `requireAuth` / `requireAdmin` / `optionalAuth` re-settent `req.user` à chaque
// requête depuis la DB (le rôle du JWT n'est pas trusté, D2/D3).

declare global {
  namespace Express {
    interface Request {
      user?: {
        userId: string
        role: string
        /** `tv` du jeton présenté (déjà égal à `users.token_version` au contrôle). */
        tokenVersion: number
        /** `sat` du jeton : heure de la connexion par lien (AD-9). */
        sessionStartedAt: number
      }
    }
  }
}

export {}
