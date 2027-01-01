import { useQuery } from '@tanstack/react-query'
import api from '../services/api'
import type { InvitationStatusUser } from '@/types/invitation'

export type { InvitationStatusUser }

/**
 * useInvitationStatus Hook
 * Récupère le statut d'invitation de tous les utilisateurs sélectionnés pour un événement
 * Inclut les utilisateurs sans invitation (statut: pending)
 */
export const useInvitationStatus = (eventId: string) => {
  const {
    data: users = [],
    isLoading,
    isLoadingError,
    refetch
  } = useQuery<InvitationStatusUser[]>({
    queryKey: ['invitationStatus', eventId],
    queryFn: async () => {
      const { data } = await api.get(`/admin/events/${eventId}/invitations/status`)
      return data.data as InvitationStatusUser[]
    },
    enabled: !!eventId,
    staleTime: 30000, // 30 secondes
    refetchInterval: 60000 // Rafraîchir toutes les minutes
  })

  return {
    users,
    isLoading,
    // Relecture ratée (chaque minute) : la liste déjà lue reste affichée, sans erreur.
    // Sinon phrase fixe, affichée telle quelle : jamais le texte technique d'axios.
    error: isLoadingError ? "Les invités n'ont pas pu être chargés. Rien n'a été modifié : réessayez." : null,
    refetch
  }
}
