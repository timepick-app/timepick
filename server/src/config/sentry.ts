import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { ExhaustiveDataCollection } from '@sentry/node'
import { scrubBreadcrumb, scrubEvent } from '@timepick/shared'

/**
 * Configuration du suivi d'erreurs (SDK Sentry → GlitchTip auto-hébergé).
 * Module pur : aucun effet de bord à l'import. `instrument.ts` appelle `Sentry.init`.
 *
 * `SENTRY_DSN` désigne le suivi propre à l'exploitant, qui prime. Absent, les
 * erreurs vont à l'équipe TimePick si un administrateur l'a accepté, sinon nulle
 * part (`error-report.service.ts`). `SENTRY_DSN_CLIENT` est le DSN servi au
 * navigateur à l'exécution ; il passe par le tunnel du serveur, donc exige que
 * le SDK serveur soit actif.
 */

/** Exigé par le SDK, jamais contacté : le transport ou le tunnel décide de l'envoi. */
export const RELAY_DSN = 'https://relais@timepick.invalid/1'

export class SentryConfigError extends Error {}

export interface SentryEnv {
  /** DSN serveur ; `undefined` ⇒ pas de suivi propre à l'exploitant. */
  dsn?: string
  /** DSN servi au navigateur ; `undefined` ⇒ erreurs du navigateur non suivies par l'exploitant. */
  clientDsn?: string
}

/** Lit et valide `SENTRY_DSN` / `SENTRY_DSN_CLIENT` (fail-fast, cf. `readS3Config`). */
export function readSentryEnv(env: NodeJS.ProcessEnv = process.env): SentryEnv {
  const dsn = env.SENTRY_DSN?.trim() || undefined
  const clientDsn = env.SENTRY_DSN_CLIENT?.trim() || undefined
  if (clientDsn && !dsn) {
    throw new SentryConfigError(
      'SENTRY_DSN_CLIENT est défini mais SENTRY_DSN est manquant — le tunnel /api/telemetry ne fonctionne que si le SDK serveur est actif',
    )
  }
  return { dsn, clientDsn }
}

/** Toutes les catégories coupées ; `satisfies` casse le build si le SDK en ajoute une. */
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
} satisfies ExhaustiveDataCollection

/** Version publiée : `APP_VERSION` (posée par l'image Docker), sinon `package.json` racine en dev. */
export function resolveRelease(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const fromEnv = env.APP_VERSION?.trim().replace(/^v/, '')
  if (fromEnv) return `timepick@${fromEnv}`
  try {
    const pkg = JSON.parse(readFileSync(path.resolve(__dirname, '..', '..', '..', 'package.json'), 'utf8')) as { version?: string }
    return pkg.version ? `timepick@${pkg.version}` : undefined
  } catch {
    return undefined
  }
}

let userSalt: Buffer | undefined

/** Sel propre à l'instance : dérivé de `JWT_SECRET` avec une étiquette de contexte fixe. */
function getUserSalt(): Buffer {
  if (!userSalt) {
    const secret = process.env.JWT_SECRET
    if (!secret) throw new SentryConfigError('JWT_SECRET est requis pour dériver le sel du suivi d\'erreurs')
    userSalt = createHmac('sha256', secret).update('timepick:sentry:user-id:v1').digest()
  }
  return userSalt
}

/** Identifiant d'utilisateur rapporté : HMAC-SHA256 de l'id, salé par instance (jamais l'id ni l'e-mail). */
export function hashUserId(userId: string): string {
  return createHmac('sha256', getUserSalt()).update(userId).digest('hex')
}

export { scrubBreadcrumb as beforeBreadcrumb, scrubEvent as beforeSend }
