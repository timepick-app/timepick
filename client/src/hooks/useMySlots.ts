import { useQuery } from '@tanstack/react-query'
import type { AxiosError } from 'axios'
import api from '@/services/api'
import type { MySlotsResponse } from '@/types/member'

/**
 * useMySlots — charge les créneaux à venir du membre connecté via
 * `GET /api/me/slots` (Mon agenda, « Mes prochains créneaux »).
 *
 * - `staleTime: 5 min` (AR12 upcoming) : la liste change rarement en session.
 * - `retry` : plafonné à 3, exclut le 401 (intercepteur axios → déconnexion +
 *   redirection `/login?reason=session_expired`).
 */
export function useMySlots() {
  return useQuery<MySlotsResponse>({
    queryKey: ['me', 'slots'],
    queryFn: async () => {
      const { data } = await api.get('/me/slots')
      return data.data as MySlotsResponse
    },
    staleTime: 5 * 60 * 1000,
    retry: (failureCount, error) => failureCount < 3 && (error as AxiosError).response?.status !== 401,
  })
}
