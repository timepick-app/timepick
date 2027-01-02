import { useCallback, useEffect, useId } from 'react'
import { keepPreviousData, useIsMutating, useMutation, useQuery, useQueryClient, type MutationKey, type QueryClient } from '@tanstack/react-query'
import type {
  AdminHoursEntryItem,
  HourEntriesValidationResult,
  HourEntryRef,
  HourEntryRejectionInput,
  HourValidationSetting,
  HourValidationUpdateResult,
  DeclaredHourEntries,
  DeclaredHourEntry,
  HourEntriesSort,
  HourEntryStatus,
} from '@timepick/shared'
import { toast } from 'sonner'
import { usePollingConfig } from '@/hooks/usePollingConfig'
import { counted } from '@/lib/counted'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import api, { type ApiResponse } from '@/services/api'

/**
 * Validation des heures déclarées, côté administrateur. Toutes les clés sont
 * sous `['admin', 'hours']` : une écriture d'heure les relit par préfixe.
 */
const ENTRIES_KEY = ['admin', 'hours', 'entries'] as const
export const HOUR_ENTRIES_LIST_KEY = [...ENTRIES_KEY, 'list'] as const
const SETTING_KEY = ['admin', 'hours', 'validation'] as const
const REVIEW_KEY = ['admin', 'hours', 'review'] as const
/** Décision en attente de réseau, dite par l'écran qui l'a lancée. */
export const OFFLINE_VALIDATION_TEXT = 'Vous êtes hors ligne : la validation partira au retour de la connexion.'
/** Un écran n'envoie qu'une validation à la fois. */
export const OTHER_VALIDATION_TEXT = "Une autre déclaration est en cours de validation : attendez qu'elle se termine."

/** Relecture périodique au rythme réglé dans Paramètres → Calendrier. */
export function usePolling() {
  const { data, fallbackInterval } = usePollingConfig()
  const interval = data?.interval ?? fallbackInterval
  return { refetchInterval: interval > 0 ? interval : (false as const), staleTime: interval }
}

/** Nombre de déclarations à valider (menu, tableau de bord) ; 0 tant qu'il n'est pas lu. */
export function usePendingHourEntriesCount(): number {
  const { data } = useQuery<number>({
    queryKey: [...ENTRIES_KEY, 'pending-count'],
    queryFn: async () => (await api.get<ApiResponse<{ count: number }>>('/admin/hour-entries/pending/count')).data.data.count,
    ...usePolling(),
  })
  return data ?? 0
}

export interface HourEntriesParams {
  /** Vide : tous les statuts. */
  statuses: HourEntryStatus[]
  search: string
  sort: HourEntriesSort
  order: 'asc' | 'desc'
  page: number
  limit: number
}

/** Une page de déclarations, tous exercices et hors exercice ; la page précédente reste affichée pendant la lecture. */
export function useHourEntries({ statuses, ...params }: HourEntriesParams, enabled: boolean) {
  const status = statuses.length > 0 ? statuses.join(',') : undefined
  return useQuery<DeclaredHourEntries>({
    queryKey: [...HOUR_ENTRIES_LIST_KEY, { status, ...params }],
    queryFn: async () =>
      (await api.get<ApiResponse<DeclaredHourEntries>>('/admin/hour-entries', { params: { status, ...params } })).data.data,
    placeholderData: keepPreviousData,
    ...usePolling(),
    staleTime: 0,
    enabled,
  })
}

/** Relit une déclaration dans son état actuel, pour l'ouvrir ; échec immédiat hors ligne. */
export function useReadHourEntry() {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (id: string) => (await api.get<ApiResponse<DeclaredHourEntry>>(`/admin/hour-entries/${id}`)).data.data,
  })
}

/**
 * Relit tout ce qu'une décision change. Attendue par la mutation : ses rappels
 * s'exécutent une fois l'écran à jour (focus rendu, ligne retirée).
 */
const invalidateAfterReview = (queryClient: QueryClient) =>
  Promise.all([['admin', 'hours'], ['admin', 'users'], ['me', 'hours']].map((queryKey) => queryClient.invalidateQueries({ queryKey })))

/**
 * Une décision est en cours d'envoi : le dialogue ou le panneau qui l'a lancée
 * reste ouvert, sinon son résultat (échec compris) ne serait annoncé nulle part.
 * Une décision suspendue hors ligne ne retient rien : fermer l'abandonne.
 */
export const useIsReviewingHours = (): boolean =>
  useIsMutating({ mutationKey: REVIEW_KEY, predicate: ({ state }) => !state.isPaused }) > 0

/**
 * Abandonne la décision suspendue hors ligne de cet écran, et dit s'il y en
 * avait une. Appelé aussi au démontage : une décision dont l'écran est fermé ne
 * doit pas partir plus tard.
 */
function useAbandonPaused(mutationKey: MutationKey): () => boolean {
  const cache = useQueryClient().getMutationCache()
  const id = mutationKey.at(-1)
  const abandon = useCallback(() => {
    const paused = cache.findAll({ mutationKey: [...REVIEW_KEY, id], predicate: ({ state }) => state.isPaused })
    for (const mutation of paused) cache.remove(mutation)
    return paused.length > 0
  }, [cache, id])
  useEffect(() => () => void abandon(), [abandon])
  return abandon
}

/**
 * Valide des déclarations ; le résultat dit lesquelles ne l'ont pas été.
 * Messages : affaire de l'appelant. Hors ligne, l'envoi attend le retour de la
 * connexion (`isPaused`) ; `abandon` y renonce.
 */
export function useValidateHourEntries() {
  const queryClient = useQueryClient()
  const mutationKey = [...REVIEW_KEY, useId()]
  const abandonPaused = useAbandonPaused(mutationKey)
  const mutation = useMutation({
    mutationKey,
    mutationFn: async (entries: HourEntryRef[]) =>
      (await api.post<ApiResponse<HourEntriesValidationResult>>('/admin/hour-entries/validation', { entries })).data.data,
    onSettled: () => invalidateAfterReview(queryClient),
  })
  const { reset } = mutation
  const abandon = useCallback(() => {
    if (abandonPaused()) reset()
  }, [abandonPaused, reset])
  return { ...mutation, abandon }
}

/**
 * Refuse une déclaration, motif obligatoire. Messages : affaire de l'appelant.
 * Hors ligne, l'envoi attend le retour de la connexion (`isPaused`) ; démonter
 * l'appelant l'abandonne.
 */
export function useRejectHourEntry() {
  const queryClient = useQueryClient()
  const mutationKey = [...REVIEW_KEY, useId()]
  useAbandonPaused(mutationKey)
  return useMutation({
    mutationKey,
    mutationFn: async ({ id, ...input }: HourEntryRejectionInput & { id: string }) =>
      (await api.post<ApiResponse<AdminHoursEntryItem>>(`/admin/hour-entries/${id}/rejection`, input)).data.data,
    onSettled: () => invalidateAfterReview(queryClient),
  })
}

/** Réglage « les heures déclarées attendent une validation » et nombre de déclarations en attente. */
export function useHourValidationSetting() {
  return useQuery<HourValidationSetting>({
    queryKey: SETTING_KEY,
    queryFn: async () => (await api.get<ApiResponse<HourValidationSetting>>('/admin/hours/validation')).data.data,
    staleTime: 0,
  })
}

/**
 * Change le réglage ; le désactiver valide les déclarations en attente, dont le nombre réel est annoncé.
 * Hors ligne, échec immédiat : gardé en attente, l'envoi validerait tout au retour
 * du réseau, d'après un nombre périmé et sans pouvoir être annulé.
 */
export function useUpdateHourValidation() {
  const queryClient = useQueryClient()
  return useMutation({
    networkMode: 'always',
    mutationFn: async (enabled: boolean) =>
      (await api.put<ApiResponse<HourValidationUpdateResult>>('/admin/hours/validation', { enabled })).data.data,
    onSettled: () => invalidateAfterReview(queryClient),
    onSuccess: ({ enabled, validated }) => {
      toast.success(
        enabled
          ? 'Les prochaines heures déclarées attendront une validation.'
          : `Validation désactivée${validated > 0 ? ` : ${counted(validated, 'déclaration validée', 'déclarations validées')}` : ''}.`,
      )
    },
    onError: (err) => {
      toast.error(userFacingErrorMessage(err, "Le réglage n'a pas été enregistré. Il est inchangé, réessayez."))
    },
  })
}
