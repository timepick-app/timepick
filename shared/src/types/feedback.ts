/**
 * Signalements envoyés depuis l'application (retours utilisateurs).
 *
 * Bornes appliquées deux fois avec la même valeur : par le validateur Zod du
 * serveur (refus 400) et par la fenêtre de signalement (compteur, `maxLength`).
 */

/** « Quelque chose ne marche pas », « J'ai une idée », « Je n'arrive pas à faire quelque chose ». */
export const FEEDBACK_TYPES = ['bug', 'idea', 'question'] as const
export type FeedbackType = (typeof FEEDBACK_TYPES)[number]

/** Traitement par l'admin : nouveau, en cours, traité. */
export const FEEDBACK_STATUSES = ['new', 'in_progress', 'closed'] as const
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number]

/**
 * Transmission à l'équipe TimePick, pilotée par le serveur : `disabled` (sans
 * accord ou accord retiré, ou question), `pending` (essais automatiques en
 * cours), `sending`, `sent`, `failed` (abandonnée ou refusée).
 */
export const FEEDBACK_FORWARD_STATUSES = ['disabled', 'pending', 'sending', 'sent', 'failed'] as const
export type FeedbackForwardStatus = (typeof FEEDBACK_FORWARD_STATUSES)[number]

/** Types transmis à l'équipe TimePick quand l'administrateur l'a accepté ; `question` reste dans l'instance. */
export const FEEDBACK_FORWARDED_TYPES: readonly FeedbackType[] = ['bug', 'idea']

/** Longueur maximale du message, après élagage. */
export const FEEDBACK_MESSAGE_MAX = 5000

/** Nombre maximal d'erreurs récentes jointes au contexte. */
export const FEEDBACK_RECENT_ERRORS_MAX = 10

/** Libellés des types vus par l'auteur (fenêtre de signalement, accusé de réception). */
export const FEEDBACK_TYPE_LABELS: Record<FeedbackType, string> = {
  bug: 'Quelque chose ne marche pas',
  idea: "J'ai une idée",
  question: "Je n'arrive pas à faire quelque chose",
}

/** Libellés courts des types, pour l'administration (tableau, filtres, détail). */
export const FEEDBACK_TYPE_SHORT_LABELS: Record<FeedbackType, string> = {
  bug: 'Problème',
  idea: 'Idée',
  question: 'Question',
}

/** Libellés des statuts de traitement. */
export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: 'Nouveau',
  in_progress: 'En cours',
  closed: 'Traité',
}

/** Ligne de `GET /api/admin/feedback`, la plus récente d'abord. */
export interface FeedbackListItem {
  id: string
  type: FeedbackType
  status: FeedbackStatus
  /** Début du message, coupé par le serveur. */
  excerpt: string
  authorFirstName: string
  authorLastName: string | null
  createdAt: string
}

/** Réponse de `GET /api/admin/feedback/:id` et de `PATCH /api/admin/feedback/:id`. */
export interface FeedbackDetail {
  id: string
  type: FeedbackType
  status: FeedbackStatus
  message: string
  /**
   * Contexte technique tel qu'enregistré (clés de la fenêtre de signalement,
   * plus `role` posé par le serveur). Lu sans confiance : une clé peut manquer.
   */
  context: Record<string, unknown>
  forwardStatus: FeedbackForwardStatus
  /** Numéro du retour chez l'équipe TimePick, une fois transmis. */
  forwardNumber: number | null
  closedAt: string | null
  createdAt: string
  updatedAt: string
  author: { id: string; email: string; firstName: string; lastName: string | null }
}
