import { useMutation, useQueryClient } from '@tanstack/react-query'
import api, { type ApiResponse } from '../services/api'
import { toast } from 'sonner'
import type { PollingConfig } from './usePollingConfig'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'

/**
 * Convertir les secondes en millisecondes
 */
export const secondsToMs = (seconds: number): number => seconds * 1000

/**
 * Convertir les millisecondes en secondes
 */
export const msToSeconds = (ms: number): number => Math.round(ms / 1000)

/**
 * useUpdatePollingConfig Hook
 * Mutation pour mettre à jour la fréquence de polling
 *
 * Features:
 * - Invalidation automatique du cache React Query
 * - Toast notifications pour succès/erreur
 * - Conversion automatique secondes ↔ millisecondes
 *
 * @returns Mutation result avec état et fonction de mise à jour
 *
 * @example
 * const { mutate: updateInterval, isPending } = useUpdatePollingConfig()
 * updateInterval(60) // 60 secondes
 */
export const useUpdatePollingConfig = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (intervalSeconds: number): Promise<PollingConfig> => {
      // Convertir en millisecondes pour l'API
      const intervalMs = secondsToMs(intervalSeconds)

      const { data } = await api.put<ApiResponse<PollingConfig>>(
        '/admin/config/polling-interval',
        { interval: intervalMs }
      )
      return data.data
    },
    onSuccess: (_data, updatedInterval) => {
      // Invalider le cache de la configuration pour forcer un re-fetch
      queryClient.invalidateQueries({ queryKey: ['config', 'polling-interval'] })

      // Toast de confirmation avec la valeur en secondes (plus lisible)
      toast.success(`Fréquence de polling mise à jour : ${updatedInterval} secondes`)
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(
          err,
          "L'enregistrement de l'intervalle de rafraîchissement a échoué. Vos modifications sont toujours à l'écran, réessayez."
        )
      )
    }
  })
}
