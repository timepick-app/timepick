import { FEEDBACK_RECENT_ERRORS_MAX } from '@timepick/shared'

/** Borne du message d'une erreur, la même que celle du serveur. */
const MESSAGE_MAX = 300

/**
 * Dernières erreurs rencontrées dans l'onglet, jointes au signalement envoyé
 * par l'utilisateur. Forme acceptée par `POST /api/me/feedback`
 * (`context.recentErrors`).
 */
export type RecentError =
  | { kind: 'react' | 'window' | 'unhandledrejection'; message: string; at: string }
  | { kind: 'api'; method: string; url: string; status: number | null; code: string | null; at: string }

/** Tampon circulaire en mémoire seulement : rien n'est écrit dans le navigateur. */
const buffer: RecentError[] = []

function push(entry: RecentError): void {
  buffer.push(entry)
  if (buffer.length > FEEDBACK_RECENT_ERRORS_MAX) buffer.shift()
}

/** Chemin sans query string ni fragment : un lien magique y porte son jeton. */
export function withoutQuery(value: string): string {
  return value.replace(/[?#][\s\S]*$/, '')
}

function describe(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`
  if (typeof error === 'string') return error
  return 'Erreur sans message'
}

/** Erreur d'exécution : rendu React, `window.onerror`, promesse rejetée sans traitement. */
export function recordRuntimeError(kind: 'react' | 'window' | 'unhandledrejection', error: unknown): void {
  push({ kind, message: describe(error).slice(0, MESSAGE_MAX), at: new Date().toISOString() })
}

interface ApiFailure {
  code?: string
  config?: { method?: string; url?: string }
  response?: { status?: number; data?: unknown }
}

function errorCodeOf(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const envelope = data as { code?: unknown; error?: { code?: unknown } }
  const code = envelope.error?.code ?? envelope.code
  return typeof code === 'string' ? code.slice(0, 64) : null
}

/**
 * Requête d'API en échec, sans ses paramètres (seule l'URL de la route, coupée
 * au premier `?`). Exclues : les requêtes annulées par l'application, qui ne
 * sont pas des erreurs, et le parcours de connexion (`/auth/`), dont les
 * URL portent le jeton du lien magique.
 */
export function recordApiError(error: ApiFailure): void {
  if (error.code === 'ERR_CANCELED') return
  const url = withoutQuery(error.config?.url ?? '')
  if (url.includes('/auth/')) return
  push({
    kind: 'api',
    method: (error.config?.method ?? 'get').toUpperCase().slice(0, 10),
    url,
    status: error.response?.status ?? null,
    code: errorCodeOf(error.response?.data),
    at: new Date().toISOString(),
  })
}

/** Copie des erreurs retenues, de la plus ancienne à la plus récente. */
export function recentErrors(): RecentError[] {
  return [...buffer]
}

/** Erreurs hors React : script en échec, promesse rejetée sans `catch`. */
export function listenToWindowErrors(): void {
  window.addEventListener('error', (event) => recordRuntimeError('window', event.error ?? event.message))
  window.addEventListener('unhandledrejection', (event) => recordRuntimeError('unhandledrejection', event.reason))
}
