import type { FeedbackType } from '@timepick/shared'
import type { FeedbackContext } from '@/lib/feedbackContext'
import api, { type ApiResponse } from './api'

export interface FeedbackSent {
  id: string
  /** `false` : le signalement est enregistré, mais la copie par e-mail n'est pas partie. */
  acknowledgementSent: boolean
  /** Problème ou idée dont une copie est transmise à l'équipe TimePick (décidé par le serveur). */
  forwarded: boolean
}

/** Envoie un signalement à l'équipe de l'organisation (`POST /api/me/feedback`). */
export const sendFeedback = async (input: {
  type: FeedbackType
  message: string
  context: FeedbackContext
  /** La fenêtre annonçait la transmission à l'équipe TimePick : sans annonce, le serveur ne transmet pas. */
  forwardingAnnounced: boolean
}): Promise<FeedbackSent> => {
  const { data } = await api.post<ApiResponse<FeedbackSent>>('/me/feedback', input)
  return data.data
}
