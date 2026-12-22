import type { FeedbackType } from '@timepick/shared'
import type { FeedbackContext } from '@/lib/feedbackContext'
import api, { type ApiResponse } from './api'

export interface FeedbackSent {
  id: string
  /** `false` : le signalement est enregistré, mais la copie par e-mail n'est pas partie. */
  acknowledgementSent: boolean
  /** Problème ou idée qui sera transmis à l'équipe technique de l'application (décidé par le serveur). */
  forwarded: boolean
}

/** Envoie un signalement à l'équipe de l'organisation (`POST /api/me/feedback`). */
export const sendFeedback = async (input: {
  type: FeedbackType
  message: string
  context: FeedbackContext
}): Promise<FeedbackSent> => {
  const { data } = await api.post<ApiResponse<FeedbackSent>>('/me/feedback', input)
  return data.data
}
