import jwt from 'jsonwebtoken'

const JWT_SECRET = process.env.JWT_SECRET || 'test-secret'

/**
 * Génère un token JWT pour les tests
 * @param userId - ID de l'utilisateur
 * @param expiresIn - Expiration (défaut: '1h')
 * @returns Token JWT valide
 */
/**
 * Claims d'un jeton de SESSION (AD-9) : sans `kind: 'session'` et `sat`, requireAuth
 * refuse le jeton (401). À répandre dans tout payload de session signé à la main.
 */
export function sessionClaims(): { kind: 'session'; sat: number } {
  return { kind: 'session', sat: Math.floor(Date.now() / 1000) }
}

export function generateTestToken(userId: string, expiresIn = '1h'): string {
  // Cast to any to bypass incorrect type definitions in @types/jsonwebtoken
  // The expiresIn option is valid but types are incorrect
  return jwt.sign(
    { ...sessionClaims(), userId },
    JWT_SECRET,
    { expiresIn } as any
  )
}
