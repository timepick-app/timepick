import api, { type ApiResponse } from './api'

/** Configuration d'exécution servie par `GET /api/public/config` (anonyme). */
export interface PublicConfig {
  /** DSN client du suivi d'erreurs ; `null` ⇒ suivi d'erreurs désactivé. */
  sentryDsn: string | null
  /** Problèmes et idées transmis à l'équipe technique de l'application. */
  feedbackForwarding: boolean
}

export const getPublicConfig = async (): Promise<PublicConfig> => {
  const { data } = await api.get<ApiResponse<PublicConfig>>('/public/config')
  return data.data
}
