/**
 * Barrel @timepick/shared — types de contrat d'API (shape wire camelCase).
 *
 * Source unique pour les types dupliqués entre client et serveur. Rempli
 * progressivement : Phase 1 étape 1 (Groupe A : Slot, Booking, Invitation*,
 * Event), puis Phase 2 (Groupe B + constantes runtime + Zod).
 * Chaque type migré ajoute un `export * from './types/<name>'` ci-dessous.
 */

// Groupe A — migration en cours.
export * from './types/booking'
export * from './types/slot'
export * from './types/user'
export * from './types/invitation'
export * from './types/event'
export * from './types/hours'
export * from './types/memberGroup'
export * from './types/timezone'
export * from './types/feedback'
export * from './types/sharing'

// Phase 2 — constantes runtime cross-boundary.
export * from './constants/cssNamedColors'
export * from './constants/email'
export * from './constants/timezones'

// Contrat d'erreur — source unique des codes portés par les réponses d'API.
export * from './errorCodes'

// Épuration des événements Sentry (query strings, e-mails) — client + serveur.
export * from './sentryScrub'
