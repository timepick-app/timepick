import type { ApiErrorEnvelope } from '@/types/apiError'

/** Objet `error` de la forme étiquetée `{ error: { code, message[, details] } }`, sinon `undefined`. */
function labelledError(err: unknown) {
  const error = (err as ApiErrorEnvelope | null | undefined)?.response?.data?.error
  return typeof error === 'object' && error !== null ? error : undefined
}

/**
 * Code d'erreur d'une réponse en forme étiquetée. Une forme plate, une erreur
 * sans réponse (réseau) ou `null` n'ont pas de code.
 */
export function apiErrorCode(err: unknown): string | undefined {
  return labelledError(err)?.code
}

/** Échec sans réponse du serveur (coupure, délai) : l'écriture a pu avoir lieu, seule une relecture le dit. */
export function isUnanswered(err: unknown): boolean {
  return !!err && !(err as ApiErrorEnvelope).response
}

/** La réponse porte-t-elle ce code d'erreur (forme étiquetée) ? */
export function hasErrorCode(err: unknown, code: string): boolean {
  return apiErrorCode(err) === code
}

/**
 * `details` d'une réponse en forme étiquetée, non validé : l'appelant le type
 * d'après le code qu'il vient de tester (ex. `HourEntryConflict` pour
 * `HOUR_ENTRY_OVERLAP`).
 */
export function apiErrorDetails<T>(err: unknown): T | undefined {
  return labelledError(err)?.details as T | undefined
}
