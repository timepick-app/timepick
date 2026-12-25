import type { ErrorTracking, FeedbackForwarding } from '@timepick/shared'
import api, { type ApiResponse } from './api'

/** Configuration d'exécution servie par `GET /api/public/config` (anonyme). */
export interface PublicConfig {
  /** DSN client du suivi d'erreurs ; `null` ⇒ navigateur sans suivi. Jamais contacté : tout passe par le tunnel. */
  sentryDsn: string | null
  /** Destinataire des erreurs, annoncé par la page Confidentialité. */
  errorTracking: ErrorTracking
  /** Des erreurs ont été transmises à l'équipe TimePick depuis moins de 30 jours : elle les garde encore. */
  errorCopies: boolean
  /** Transmission des problèmes et idées à l'équipe TimePick. */
  feedbackForwarding: FeedbackForwarding
}

export const getPublicConfig = async (): Promise<PublicConfig> => {
  const { data } = await api.get<ApiResponse<PublicConfig>>('/public/config')
  return data.data
}
