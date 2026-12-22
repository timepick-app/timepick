import type { FeedbackType } from '@timepick/shared'

export interface FeedbackOpenRequest {
  /** Type présélectionné : `bug` depuis une carte ou une bannière d'erreur. */
  type?: FeedbackType
}

type Host = (request: FeedbackOpenRequest) => void

let host: Host | null = null

/**
 * Ouvre la fenêtre de signalement, comme `toast()` de sonner : un appel de
 * module, sans contexte React, depuis le menu utilisateur, l'en-tête mobile
 * et les cartes d'erreur. L'hôte unique est `FeedbackHost`, monté par `App`.
 */
export function openFeedback(request: FeedbackOpenRequest = {}): void {
  host?.(request)
}

/** Réservé à `FeedbackHost` ; renvoie la fonction qui le désinscrit. */
export function registerFeedbackHost(next: Host): () => void {
  host = next
  return () => {
    if (host === next) host = null
  }
}
