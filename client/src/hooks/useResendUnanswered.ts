import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from '../services/api'
import { toast } from 'sonner'
import { counted } from '@/lib/counted'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'

/**
 * useResendUnanswered Hook
 * Relance les invitations sans réponse depuis plus de 3 jours pour un événement.
 *
 * Le serveur renvoie `{ targeted, resent, failed }` : destinataires ciblés, envois
 * réussis, et la différence (échecs d'envoi par destinataire). Le toast reflète
 * fidèlement ces cas — un échec partiel n'est jamais présenté comme un succès
 * complet (correctif C1).
 *
 * `resend` accepte les options de `mutate` (onSuccess/onError/onSettled) afin que
 * l'appelant ferme le dialog de confirmation AU SUCCÈS seulement : sur erreur le
 * dialog reste ouvert, le toast d'erreur s'affiche et l'admin peut réessayer.
 */
export const useResendUnanswered = (eventId: string) => {
  const queryClient = useQueryClient()

  const mutation = useMutation({
    mutationFn: async () => {
      const { data } = await api.post(`/admin/events/${eventId}/invitations/resend-unanswered`)
      return data.data as { targeted: number; resent: number; failed: number }
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['analytics', 'event-activity'] })
      queryClient.invalidateQueries({ queryKey: ['analytics', 'engagement'] })
      const { targeted, resent, failed } = result
      if (targeted === 0) {
        toast.info('Aucune invitation à relancer')
      } else if (failed === 0) {
        toast.success(counted(resent, 'invitation relancée', 'invitations relancées'))
      } else if (resent > 0) {
        toast.warning(`${counted(resent, 'invitation relancée', 'invitations relancées')}, ${counted(failed, "échec d'envoi", "échecs d'envoi")}`)
      } else {
        toast.error("Échec de la relance : aucun e-mail n'a pu être envoyé")
      }
    },
    onError: (err) => {
      toast.error(userFacingErrorMessage(err, "La relance a échoué. Aucune invitation n'a été relancée, réessayez."))
    },
  })

  return {
    resend: (opts?: Parameters<typeof mutation.mutate>[1]) => mutation.mutate(undefined, opts),
    isResending: mutation.isPending,
  }
}
