/** Codes de refus de `/v1` : contrat avec les installations, figé. */
export type ErrorCode =
  | 'INVALID_PAYLOAD'
  | 'PAYLOAD_TOO_LARGE'
  | 'NOT_FOUND'
  | 'UNSUPPORTED_VERSION'
  | 'UNKNOWN_TOKEN'
  | 'INSTALLATION_BLOCKED'
  | 'REGISTRATION_CLOSED'
  | 'IN_PROGRESS'
  | 'RATE_LIMITED'
  | 'ERASED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'INTERNAL_ERROR'
  // Page de lecture seulement, hors contrat.
  | 'FORBIDDEN'

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message: string,
    /** Secondes, pour l'en-tête `Retry-After`. */
    public readonly retryAfter?: number,
  ) {
    super(message)
  }
}

export const rateLimited = (message: string, retryAfter: number) =>
  new HttpError(429, 'RATE_LIMITED', message, Math.max(1, Math.ceil(retryAfter)))
