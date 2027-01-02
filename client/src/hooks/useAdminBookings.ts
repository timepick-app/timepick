import { useMutation, useQueryClient, type QueryClient, type UseMutationResult } from '@tanstack/react-query'
import type { AdminBookingInput } from '@timepick/shared'
import api from '@/services/api'

/**
 * Relecture après une inscription ou un retrait, succès OU échec : un refus dit
 * que la liste affichée est périmée, et une réponse perdue ne dit pas si
 * l'écriture a eu lieu.
 */
function invalidateBookings(queryClient: QueryClient, eventId: string): void {
  for (const queryKey of [
    ['slots', eventId],
    ['invitationStatus', eventId],
    ['events', eventId, 'users'],
    ['public-slots'],
    ['users'],
    ['user'],
    ['admin', 'hours'],
    ['admin', 'users'],
    ['me', 'slots'],
    ['me', 'hours'],
    // Une réservation du membre vaut réponse : l'alerte « sans réponse » en dépend.
    ['analytics'],
  ]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}

export type BookMemberMutation = UseMutationResult<void, Error, AdminBookingInput>

/** Inscrit un membre sur un créneau, au nom de l'administrateur connecté. */
export function useBookMember(eventId: string, slotId: string): BookMemberMutation {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: AdminBookingInput) => {
      await api.post(`/admin/slots/${slotId}/bookings`, input)
    },
    onSettled: () => invalidateBookings(queryClient, eventId),
  })
}

/** Retire un inscrit d'un créneau. */
export function useRemoveBooking(eventId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ bookingId, notify }: { bookingId: string; notify: boolean }) => {
      await api.delete(`/admin/bookings/${bookingId}`, { params: { notify } })
    },
    onSettled: () => invalidateBookings(queryClient, eventId),
  })
}
