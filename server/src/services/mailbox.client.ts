import { getMailboxUrl } from '../config/mailbox'

/**
 * Client HTTP de la boîte aux lettres (`/v1`, format figé). Aucune méthode ne
 * lève : un refus se lit dans `code`. Le laissez-passer et le message
 * n'apparaissent dans aucun résultat.
 */

/** La boîte se borne à 50 s. */
const TIMEOUT_MS = 60_000
const RETRY_AFTER_MAX_S = 24 * 3600

/** Refus de la boîte. `UNREACHABLE` : pas de réponse, ou réponse sans code reconnu (proxy, page d'erreur). */
const REFUSALS = [
  'INVALID_PAYLOAD',
  'PAYLOAD_TOO_LARGE',
  'NOT_FOUND',
  'UNSUPPORTED_VERSION',
  'UNKNOWN_TOKEN',
  'INSTALLATION_BLOCKED',
  'REGISTRATION_CLOSED',
  'IN_PROGRESS',
  'RATE_LIMITED',
  'ERASED',
  'UPSTREAM_UNAVAILABLE',
  'INTERNAL_ERROR',
] as const
export type MailboxRefusal = (typeof REFUSALS)[number] | 'UNREACHABLE'

export interface MailboxFailure {
  ok: false
  code: MailboxRefusal
  /** Attente demandée, en secondes (`IN_PROGRESS`, `RATE_LIMITED`). */
  retryAfter: number
  /** Pour le journal. */
  detail: string
}
type MailboxResult<T> = { ok: true; data: T } | MailboxFailure

interface Call<T> {
  method: string
  path: string
  token?: string
  body?: unknown
  /** Lit la réponse acceptée ; `null` : réponse inattendue. */
  accept: (status: number, body: unknown) => T | null
}

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined

function retryAfterOf(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'))
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, RETRY_AFTER_MAX_S) : 60
}

async function call<T>({ method, path, token, body, accept }: Call<T>): Promise<MailboxResult<T>> {
  const unreachable = (detail: string): MailboxFailure => ({ ok: false, code: 'UNREACHABLE', retryAfter: 0, detail })
  const url = getMailboxUrl()
  if (!url) return unreachable('aucune adresse')
  try {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        ...(token !== undefined && { Authorization: `Bearer ${token}` }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      // Une redirection emporterait le message ailleurs que chez la boîte.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const text = await response.text()
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      json = undefined
    }
    if (response.ok) {
      const data = accept(response.status, json)
      return data === null ? unreachable(`réponse ${response.status} inattendue`) : { ok: true, data }
    }
    const received = field(field(json, 'error'), 'code')
    const code = REFUSALS.find((known) => known === received)
    if (!code) return unreachable(`réponse ${response.status} sans code reconnu`)
    return { ok: false, code, retryAfter: retryAfterOf(response), detail: `${response.status} ${code}` }
  } catch (error) {
    return unreachable(error instanceof Error ? error.message : 'erreur réseau')
  }
}

export const registerInstallation = () =>
  call({
    method: 'POST',
    path: '/v1/installations',
    accept: (_status, body) => {
      const label = field(field(body, 'data'), 'label')
      const token = field(field(body, 'data'), 'token')
      return typeof label === 'string' && label && typeof token === 'string' && token ? { label, token } : null
    },
  })

/** Dépose un retour ; rejoué, rend le même numéro. Sans corps, la boîte refuse et ne crée rien. */
export const putFeedback = (token: string, feedbackId: string, body?: unknown) =>
  call({
    method: 'PUT',
    path: `/v1/feedback/${feedbackId}`,
    token,
    body,
    accept: (_status, answer) => {
      const issueNumber = field(field(answer, 'data'), 'issueNumber')
      return Number.isInteger(issueNumber) ? (issueNumber as number) : null
    },
  })

/** Transmet une erreur technique ; jamais rejouée. */
export const postError = (token: string, body: unknown) =>
  call({
    method: 'POST',
    path: '/v1/errors',
    token,
    body,
    accept: (status) => (status === 202 ? true : null),
  })

/** Fait effacer la copie d'un retour ; accepté même si la boîte ne le connaît pas. */
export const deleteFeedback = (token: string, feedbackId: string) =>
  call({
    method: 'DELETE',
    path: `/v1/feedback/${feedbackId}`,
    token,
    accept: (status) => (status === 204 ? true : null),
  })

/** Délai avant l'essai suivant : 1, 5, 25, 125 minutes, puis `cap` minutes. */
export const backoffMinutes = (attempts: number, cap = 6 * 60) => [1, 5, 25, 125][attempts - 1] ?? cap
