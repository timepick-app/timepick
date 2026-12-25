/**
 * « Aider à améliorer TimePick » : ce qu'un administrateur accepte de
 * transmettre à l'équipe TimePick, et l'état de cette transmission.
 */

/**
 * Choix proposés. `feedback` : problèmes et idées envoyés par les membres.
 * `errors` : erreurs techniques de l'application, envoyées automatiquement.
 */
export const SHARING_PURPOSES = ['feedback', 'errors'] as const
export type SharingPurpose = (typeof SHARING_PURPOSES)[number]

/**
 * Version du texte de chaque choix. À augmenter quand un choix transmet
 * davantage, ou change de destinataire, de lieu ou de durée : l'écran d'accord redemande alors ce seul choix, et l'ancien
 * périmètre continue tant qu'aucun administrateur n'a répondu.
 */
export const SHARING_VERSIONS: Record<SharingPurpose, number> = { feedback: 2, errors: 2 }

export interface SharingChoice {
  purpose: SharingPurpose
  currentVersion: number
  /** Dernière réponse ; `null` : aucun administrateur n'a encore répondu. */
  answer: {
    granted: boolean
    version: number
    answeredAt: string
    /** `null` : compte supprimé depuis. */
    answeredBy: { firstName: string; lastName: string | null } | null
  } | null
  transmission: SharingTransmission
}

/**
 * `off` : pas d'accord. `registering` : accord donné, inscription en attente.
 * `closed` : l'équipe TimePick n'accepte pas de nouvelle organisation.
 * `blocked` : transmission suspendue par l'équipe TimePick.
 */
export type SharingTransmission = 'off' | 'registering' | 'active' | 'closed' | 'blocked'

/** Réponse de `GET` et `PUT /api/admin/settings/sharing`. */
export interface SharingSettings {
  /** Sans `errors` si l'exploitant a son propre suivi des erreurs. */
  choices: SharingChoice[]
  /** L'exploitant a son propre suivi (`SENTRY_DSN`) : aucune erreur ne part chez l'équipe TimePick. */
  errorsToOperator: boolean
  /** Identifiants des retours dont la copie ne peut pas être effacée automatiquement. */
  unerasableFeedbackIds: string[]
}

/** Corps de `PUT /api/admin/settings/sharing`. */
export interface SharingAnswersInput {
  /** `screen` : première réponse, refusée si un autre administrateur a déjà répondu. */
  origin: 'screen' | 'settings'
  /** Seulement les choix présentés, avec la version du texte affiché. */
  answers: Partial<Record<SharingPurpose, { granted: boolean; version: number }>>
}

/** Le choix attend une réponse : aucune, ou donnée sur une version antérieure du texte. */
export function sharingNeedsAnswer(choice: SharingChoice): boolean {
  return choice.answer === null || choice.answer.version < choice.currentVersion
}

/**
 * Transmission des retours, vue par un membre (`GET /api/public/config`).
 * `stopped` : plus rien n'est transmis, mais des copies l'ont été.
 */
export type FeedbackForwarding = 'active' | 'stopped' | 'off'

/**
 * Destinataire des erreurs techniques, vu par un membre (`GET /api/public/config`).
 * `operator` : suivi propre à l'exploitant.
 */
export type ErrorTracking = 'operator' | 'timepick' | 'off'
