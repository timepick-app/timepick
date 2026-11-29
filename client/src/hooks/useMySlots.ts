import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { AxiosError } from 'axios'
import api from '@/services/api'
import type { MySlotsResponse } from '@/types/member'

/**
 * useMySlots — charge l'agenda (créneaux passés + futurs) du membre connecté et
 * ses heures réalisées via `GET /api/me/slots?exerciseId=`.
 *
 * - `exerciseId` absent : le serveur résout l'exercice de référence, ou le total
 *   depuis le début s'il n'y en a aucune (`exercise: null`).
 * - Clé `['me', 'slots', exerciseId | 'reference']` : l'invalidation par préfixe
 *   `['me', 'slots']` (marquage d'une absence) atteint tous les exercices.
 * - `placeholderData: keepPreviousData` : changer d'exercice ne vide pas les
 *   listes de créneaux, identiques d'un exercice à l'autre ; la page lit
 *   `isPlaceholderData` pour ne pas afficher l'ancien total.
 * - `staleTime: 5 min` (AR12 upcoming) : la liste change rarement en session.
 * - `retry` : plafonné à 3, exclut le 401 (intercepteur axios → déconnexion +
 *   redirection `/login?reason=session_expired`) et le 404 (exercice inconnu :
 *   réessayer ne le fera pas réapparaître).
 *
 * La page `/me` ne pagine pas `past` en V1. Le contrat `nextCursor` reste exposé
 * côté API, mais aucun consommateur client ne passe de curseur aujourd'hui.
 */
export function useMySlots(exerciseId?: string) {
  return useQuery<MySlotsResponse>({
    queryKey: ['me', 'slots', exerciseId ?? 'reference'],
    queryFn: async () => {
      const { data } = await api.get('/me/slots', { params: exerciseId ? { exerciseId } : undefined })
      return data.data as MySlotsResponse
    },
    placeholderData: keepPreviousData,
    staleTime: 5 * 60 * 1000,
    retry: (failureCount, error) => {
      const status = (error as AxiosError).response?.status
      return failureCount < 3 && status !== 401 && status !== 404
    },
  })
}
