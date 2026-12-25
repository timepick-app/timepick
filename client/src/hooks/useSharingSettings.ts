import { useMutation, useQuery, useQueryClient, type UseMutationResult } from '@tanstack/react-query'
import type { SharingAnswersInput, SharingSettings } from '@timepick/shared'
import api, { type ApiResponse } from '@/services/api'
import { PUBLIC_CONFIG_QUERY_KEY } from './usePublicConfig'
import { usePollingConfig } from './usePollingConfig'

export const SHARING_QUERY_KEY = ['admin', 'sharing'] as const

const getSharingSettings = async (): Promise<SharingSettings> => {
  const { data } = await api.get<ApiResponse<SharingSettings>>('/admin/settings/sharing')
  return data.data
}

/** Accord de l'administrateur, lu une fois par `SharingGate` à l'entrée dans l'administration. */
export function useSharingSettings() {
  return useQuery({ queryKey: SHARING_QUERY_KEY, queryFn: getSharingSettings })
}

/** Même lecture, tenue à jour dans les Paramètres tant que l'inscription est en attente. */
export function useLiveSharingSettings() {
  const { data: pollingConfig, fallbackInterval } = usePollingConfig()
  const interval = pollingConfig?.interval ?? fallbackInterval
  return useQuery({
    queryKey: SHARING_QUERY_KEY,
    queryFn: getSharingSettings,
    refetchOnMount: 'always',
    refetchInterval: (query) =>
      interval > 0 && query.state.data?.choices.some(({ transmission }) => transmission === 'registering') ? interval : false,
  })
}

export type AnswerSharingMutation = UseMutationResult<SharingSettings, Error, SharingAnswersInput>

/** Enregistre un ou plusieurs choix ; l'appelant annonce le résultat. */
export function useAnswerSharing(): AnswerSharingMutation {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: SharingAnswersInput): Promise<SharingSettings> => {
      const { data } = await api.put<ApiResponse<SharingSettings>>('/admin/settings/sharing', input)
      return data.data
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(SHARING_QUERY_KEY, settings)
      // La fenêtre de retour et la page Confidentialité annoncent la transmission.
      void queryClient.invalidateQueries({ queryKey: PUBLIC_CONFIG_QUERY_KEY })
    },
  })
}

/** Références données à l'équipe TimePick : retire l'alerte des copies impossibles à effacer. */
export function useDismissUnerasable() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (feedbackIds: string[]): Promise<SharingSettings> => {
      const { data } = await api.post<ApiResponse<SharingSettings>>('/admin/settings/sharing/references-sent', { feedbackIds })
      return data.data
    },
    onSuccess: (settings) => queryClient.setQueryData(SHARING_QUERY_KEY, settings),
  })
}
