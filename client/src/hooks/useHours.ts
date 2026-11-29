import { useQuery } from '@tanstack/react-query'
import type { HoursImpact, HoursImpactTarget, HoursTable } from '@timepick/shared'
import api, { type ApiResponse } from '@/services/api'

/**
 * Tableau des heures par membre. `exerciseId` absent : le serveur résout
 * l'exercice de référence (AD-9) et renvoie `exercise: null` s'il n'y en a pas.
 *
 * `staleTime: 0` : les totaux changent après une mutation faite ailleurs
 * (créneau annulé, membre ou événement supprimé, absence marquée, exercice
 * modifié dans Paramètres, ou par un autre administrateur). Relire à chaque
 * ouverture de la page couvre toutes ces sources sans que chaque mutation ait
 * à connaître cette requête ; le défaut global de 5 min afficherait des
 * heures périmées.
 */
export function useHours(exerciseId?: string) {
  return useQuery<HoursTable>({
    queryKey: ['admin', 'hours', exerciseId ?? 'reference'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<HoursTable>>('/admin/hours', {
        params: exerciseId ? { exerciseId } : undefined,
      })
      return data.data
    },
    staleTime: 0,
  })
}

/** État de l'avertissement d'heures d'un dialogue de suppression. */
export interface HoursImpactState {
  /** Impact lu pour l'ouverture en cours ; absent tant qu'il n'est pas lu. */
  impact: HoursImpact | undefined
  /** Lecture en cours : l'action de suppression attend le chiffre (FR78). */
  isChecking: boolean
  /** Lecture échouée : la suppression reste possible, sans chiffre. */
  isError: boolean
}

/**
 * Heures réalisées que la suppression des cibles ferait disparaître (FR78,
 * AD-7), calculées par le serveur : aucun calcul d'heures ici. Lu seulement
 * dialogue ouvert (`enabled`), et relu à chaque ouverture (`staleTime: 0`) :
 * une absence marquée ou un créneau terminé depuis la dernière ouverture
 * change le chiffre. Pendant une relecture, l'ancien chiffre n'est pas
 * présenté comme actuel.
 *
 * `retry: false` : un échec ne doit pas bloquer la suppression le temps de
 * plusieurs tentatives ; le dialogue le signale et laisse confirmer.
 */
export function useHoursImpact(target: HoursImpactTarget, ids: string[], enabled: boolean): HoursImpactState {
  const idList = [...ids].sort().join(',')
  const query = useQuery<HoursImpact>({
    queryKey: ['admin', 'hours', 'impact', target, idList],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<HoursImpact>>('/admin/hours/impact', {
        params: { [target]: idList },
      })
      return data.data
    },
    enabled: enabled && idList !== '',
    staleTime: 0,
    retry: false,
  })
  const isChecking = enabled && idList !== '' && query.isFetching
  // Une relecture échouée garde l'ancien chiffre dans le cache : il n'est plus
  // présenté comme actuel.
  const isError = !isChecking && query.isError
  return {
    impact: isChecking || isError ? undefined : query.data,
    isChecking,
    isError,
  }
}
