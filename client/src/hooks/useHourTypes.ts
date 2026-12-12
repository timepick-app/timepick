import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { ERROR_CODES, type AdminHourType, type HourType, type HourTypeInput, type HourTypeUsage } from '@timepick/shared'
import { toast } from 'sonner'
import api, { type ApiResponse } from '@/services/api'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { MY_HOUR_TYPES_KEY } from '@/hooks/useMyHours'
import type { ApiErrorEnvelope } from '@/types/apiError'

const HOUR_TYPES_KEY = ['admin', 'hour-types'] as const

/**
 * Refus `409 HOUR_TYPE_NAME_TAKEN` : il désigne le champ Nom, donc s'affiche
 * sous lui (R7) plutôt qu'en toast.
 */
export const isHourTypeNameTaken = (err: unknown): boolean => hasErrorCode(err, ERROR_CODES.HOUR_TYPE_NAME_TAKEN)

/** Refus `409 HOUR_TYPE_CODE_TAKEN` : affiché sous le champ Code court (R7). */
export const isHourTypeCodeTaken = (err: unknown): boolean => hasErrorCode(err, ERROR_CODES.HOUR_TYPE_CODE_TAKEN)

function hasErrorCode(err: unknown, code: string): boolean {
  const apiError = (err as ApiErrorEnvelope | null)?.response?.data?.error
  return typeof apiError === 'object' && apiError?.code === code
}

/** Types d'heures et leurs volumes (Paramètres → Heures), dans l'ordre de création. */
export function useHourTypes() {
  return useQuery<AdminHourType[]>({
    queryKey: HOUR_TYPES_KEY,
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<AdminHourType[]>>('/admin/hour-types')
      return data.data
    },
  })
}

/**
 * Volumes relus à l'ouverture du dialogue de suppression : ce sont eux qui
 * décident du remplaçant exigé et de l'annonce chiffrée, pas la liste,
 * peut-être périmée.
 */
export function useHourTypeUsage(id: string) {
  return useQuery<HourTypeUsage>({
    queryKey: [...HOUR_TYPES_KEY, id, 'usage'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<HourTypeUsage>>(`/admin/hour-types/${id}/usage`)
      return data.data
    },
    // Jamais servi depuis le cache : des volumes périmés décideraient du remplaçant exigé.
    staleTime: 0,
    gcTime: 0,
  })
}

// Toutes les mutations relisent en `onSettled`, succès OU échec : un 404
// HOUR_TYPE_NOT_FOUND (supprimé par un autre admin) retire ainsi la ligne
// périmée.

/**
 * Après une écriture de type (spine, requêtes TanStack) : les deux listes de
 * types, dont celle du formulaire de déclaration, et les heures admin et
 * membre, dont les colonnes et les noms dépendent des types.
 */
function invalidateAfterHourTypeWrite(queryClient: QueryClient): void {
  for (const queryKey of [HOUR_TYPES_KEY, MY_HOUR_TYPES_KEY, ['admin', 'hours'], ['me', 'hours']]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}

/** Création, ou modification quand `id` est fourni. Nom ou code déjà pris : pas de toast, le formulaire l'affiche sous le champ. */
export function useSaveHourType() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, input }: { id?: string; input: HourTypeInput }): Promise<HourType> => {
      const { data } = id
        ? await api.put<ApiResponse<HourType>>(`/admin/hour-types/${id}`, input)
        : await api.post<ApiResponse<HourType>>('/admin/hour-types', input)
      return data.data
    },
    onSettled: () => invalidateAfterHourTypeWrite(queryClient),
    onSuccess: (type, { id }) => {
      toast.success(id ? `Type « ${type.name} » modifié` : `Type « ${type.name} » ajouté`)
    },
    onError: (err) => {
      if (isHourTypeNameTaken(err) || isHourTypeCodeTaken(err)) return
      toast.error(
        userFacingErrorMessage(err, "L'enregistrement du type d'heures a échoué. Votre saisie est toujours à l'écran, réessayez."),
      )
    },
  })
}

export function useSetDefaultHourType() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (type: HourType): Promise<HourType> => {
      const { data } = await api.put<ApiResponse<HourType>>(`/admin/hour-types/${type.id}/default`)
      return data.data
    },
    onSettled: () => invalidateAfterHourTypeWrite(queryClient),
    onSuccess: (type) => {
      toast.success(`« ${type.name} » est le type par défaut`)
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(err, 'La désignation du type par défaut a échoué. Le type par défaut est inchangé, réessayez.'),
      )
    },
  })
}

export function useDeleteHourType() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ type, replacementId }: { type: HourType; replacementId?: string }): Promise<void> => {
      await api.delete(`/admin/hour-types/${type.id}`, { params: replacementId ? { replacementId } : undefined })
    },
    onSettled: () => invalidateAfterHourTypeWrite(queryClient),
    onSuccess: (_data, { type }) => {
      toast.success(`Type « ${type.name} » supprimé`)
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(err, "La suppression du type d'heures a échoué. Il est toujours enregistré, réessayez."),
      )
    },
  })
}
