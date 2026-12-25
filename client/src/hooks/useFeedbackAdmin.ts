import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ERROR_CODES,
  FEEDBACK_STATUS_LABELS,
  type FeedbackDetail,
  type FeedbackForwardStatus,
  type FeedbackListItem,
  type FeedbackStatus,
} from '@timepick/shared'
import { toast } from 'sonner'
import api, { type ApiResponse } from '@/services/api'
import { hasErrorCode } from '@/lib/apiErrorCode'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'

const FEEDBACK_KEY = ['admin', 'feedback'] as const

/** Retours des membres (`/admin/feedback`), les plus récents d'abord. */
export function useFeedbackList() {
  return useQuery<FeedbackListItem[]>({
    queryKey: FEEDBACK_KEY,
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<FeedbackListItem[]>>('/admin/feedback')
      return data.data
    },
  })
}

/** Détail d'un retour ; `id` nul = panneau fermé, aucune requête. */
export function useFeedbackDetail(id: string | null) {
  return useQuery<FeedbackDetail>({
    queryKey: [...FEEDBACK_KEY, id],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<FeedbackDetail>>(`/admin/feedback/${id}`)
      return data.data
    },
    enabled: id !== null,
  })
}

/** Retour disparu (auteur supprimé entre-temps) : la liste se relit seule, rien à recharger. */
const GONE = "Ce retour n'existe plus : son auteur a été supprimé entre-temps. La liste est à jour."

/** Annonce de l'issue d'un nouvel essai, selon l'état renvoyé par le serveur. */
const RETRY_OUTCOMES: Partial<Record<FeedbackForwardStatus, { kind: 'success' | 'error' | 'info'; text: string }>> = {
  sent: { kind: 'success', text: "Retour transmis à l'équipe TimePick." },
  failed: {
    kind: 'error',
    text: "La transmission a de nouveau échoué. Le retour est conservé : réessayez plus tard.",
  },
  pending: {
    kind: 'info',
    text: "La transmission n'a pas encore abouti. Le retour est conservé : de nouveaux essais auront lieu automatiquement.",
  },
  sending: { kind: 'info', text: 'Une transmission de ce retour est déjà en cours.' },
}

/**
 * « Réessayer » : nouvel essai immédiat de transmission à l'équipe TimePick.
 * Le détail renvoyé remplace celui du cache ; un 404 (auteur supprimé
 * entre-temps) ferme le panneau, comme pour le changement de statut.
 */
export function useRetryFeedbackForward({ onGone }: { onGone: () => void }) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<FeedbackDetail> => {
      const { data } = await api.post<ApiResponse<FeedbackDetail>>(`/admin/feedback/${id}/forward`)
      return data.data
    },
    onSuccess: (detail) => {
      queryClient.setQueryData([...FEEDBACK_KEY, detail.id], detail)
      const outcome = RETRY_OUTCOMES[detail.forwardStatus]
      if (outcome) toast[outcome.kind](outcome.text)
    },
    onError: (err, id) => {
      if (hasErrorCode(err, ERROR_CODES.FEEDBACK_NOT_FOUND)) {
        queryClient.removeQueries({ queryKey: [...FEEDBACK_KEY, id], exact: true })
        queryClient.invalidateQueries({ queryKey: FEEDBACK_KEY, exact: true })
        toast.error(GONE)
        onGone()
        return
      }
      toast.error(userFacingErrorMessage(err, "La transmission n'a pas pu être relancée. Le retour est conservé : réessayez."))
    },
  })
}

/**
 * Change le statut de traitement. Le détail renvoyé remplace celui du cache ;
 * la liste est relue, succès OU échec : un 404 (auteur supprimé entre-temps)
 * retire ainsi la ligne périmée, et `onGone` ferme le panneau qui l'affichait.
 */
export function useUpdateFeedbackStatus({ onGone }: { onGone: () => void }) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: FeedbackStatus }): Promise<FeedbackDetail> => {
      const { data } = await api.patch<ApiResponse<FeedbackDetail>>(`/admin/feedback/${id}`, { status })
      return data.data
    },
    onSuccess: (detail) => {
      queryClient.setQueryData([...FEEDBACK_KEY, detail.id], detail)
      toast.success(`Retour marqué « ${FEEDBACK_STATUS_LABELS[detail.status]} »`)
    },
    onError: (err, { id }) => {
      if (hasErrorCode(err, ERROR_CODES.FEEDBACK_NOT_FOUND)) {
        queryClient.removeQueries({ queryKey: [...FEEDBACK_KEY, id], exact: true })
        toast.error(GONE)
        onGone()
        return
      }
      toast.error(
        userFacingErrorMessage(err, "Le statut n'a pas été modifié : le retour garde son statut précédent. Réessayez."),
      )
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: FEEDBACK_KEY, exact: true }),
  })
}
