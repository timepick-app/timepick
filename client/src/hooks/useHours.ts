import { useCallback } from 'react'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  ERROR_CODES,
  type HourEntryUpdate,
  type AdminHoursEntryItem,
  type AdminMemberHours,
  type DeclaredHourEntries,
  type HourEntryInput,
  type HourEntryRef,
  type HoursImpact,
  type HoursImpactTarget,
  type HoursTable,
  type HoursTotal,
  type LastHourEntry,
} from '@timepick/shared'
import api, { type ApiResponse } from '@/services/api'
import { hasErrorCode } from '@/lib/apiErrorCode'
import { HOUR_ENTRIES_LIST_KEY, usePolling } from '@/hooks/useHourValidation'
import { invalidateAfterHourWrite, storeHourEntry, type HourEntrySource } from '@/hooks/useMyHours'
import type { MemberEvent } from '@/types/member'

/**
 * Tableau des heures par membre. `exerciseId` absent : le serveur résout
 * l'exercice de référence (AD-9) et renvoie `exercise: null` s'il n'y en a pas.
 *
 * `staleTime: 0` : les totaux changent après une mutation faite ailleurs
 * (créneau annulé, membre ou événement supprimé, absence marquée, exercice
 * modifié dans Paramètres, ou par un autre administrateur). Relire à chaque
 * ouverture de la page couvre toutes ces sources sans que chaque mutation ait
 * à connaître cette requête ; le défaut global de 5 min afficherait des
 * heures périmées. Relu aussi au rythme du nombre d'heures à valider, pour que
 * les totaux suivent une décision prise ailleurs.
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
    ...usePolling(),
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

/** Cible d'un changement de type d'heures : un événement ou un créneau. */
type ReclassificationTarget = { eventId: string } | { slotId: string }

/**
 * Lecteur des heures réalisées qu'un changement de type reclasserait (FR91),
 * appelé au moment d'enregistrer : le chiffre est toujours relu
 * (`staleTime: 0`), une absence marquée ou un créneau terminé depuis
 * l'ouverture le changent. Un événement ne compte que ses créneaux sans type
 * propre : c'est le serveur qui le décide.
 */
export function useFetchReclassification(): (target: ReclassificationTarget) => Promise<HoursTotal> {
  const queryClient = useQueryClient()
  return useCallback(
    (target) =>
      queryClient.fetchQuery<HoursTotal>({
        queryKey: ['admin', 'hours', 'reclassification', target],
        queryFn: async () => {
          const { data } = await api.get<ApiResponse<HoursTotal>>('/admin/hours/reclassification', { params: target })
          return data.data
        },
        staleTime: 0,
        retry: false,
      }),
    [queryClient],
  )
}

/**
 * Après un changement de type d'un événement ou d'un créneau (reclassement,
 * spine « Requêtes TanStack ») : totaux admin, détails membres (préfixe),
 * heures du membre, et volumes de la carte « Types d'heures ».
 */
export function invalidateReclassifiedHours(queryClient: QueryClient): void {
  queryClient.invalidateQueries({ queryKey: ['admin', 'hours'] })
  queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
  queryClient.invalidateQueries({ queryKey: ['me', 'hours'] })
  queryClient.invalidateQueries({ queryKey: ['admin', 'hour-types'] })
}

/**
 * Heures d'un membre vues par l'admin (panneau du membre, FR99) :
 * `GET /api/admin/users/:id/hours?exerciseId=`. Clé
 * `['admin', 'users', id, 'hours', exerciseId]`, invalidée par préfixe après
 * toute écriture d'heure, un marquage de présence ou un reclassement.
 * `staleTime: 0` pour la même raison que le tableau.
 */
export function useMemberHoursDetail(memberId: string, exerciseId?: string, enabled = true) {
  return useQuery<AdminMemberHours>({
    enabled,
    queryKey: ['admin', 'users', memberId, 'hours', exerciseId ?? 'reference'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<AdminMemberHours>>(`/admin/users/${memberId}/hours`, {
        params: exerciseId ? { exerciseId } : undefined,
      })
      return data.data
    },
    staleTime: 0,
  })
}

/**
 * Source du formulaire de déclaration pour un membre dont l'admin gère les
 * heures (FR99, FR100) : ses événements (`/admin/users/:id/events`), sa
 * dernière déclaration, écriture par les routes admin. `member: null` (ajout
 * depuis l'en-tête, membre pas encore choisi) : rien n'est lu.
 */
export function useMemberHourEntrySource(member: { id: string; name: string } | null): HourEntrySource<AdminHoursEntryItem> {
  const queryClient = useQueryClient()
  const id = member?.id ?? null
  const eventsKey = ['admin', 'users', id, 'events']
  const { data: events = [] } = useQuery<MemberEvent[]>({
    queryKey: eventsKey,
    queryFn: async () => (await api.get<ApiResponse<MemberEvent[]>>(`/admin/users/${id}/events`)).data.data,
    enabled: id !== null,
  })
  const { data: last } = useQuery<LastHourEntry | null>({
    queryKey: ['admin', 'users', id, 'hour-entries', 'last'],
    queryFn: async () => (await api.get<ApiResponse<LastHourEntry | null>>(`/admin/users/${id}/hour-entries/last`)).data.data,
    enabled: id !== null,
  })
  const create = useMutation({
    mutationFn: async (input: HourEntryInput) =>
      (await api.post<ApiResponse<AdminHoursEntryItem>>(`/admin/users/${id}/hour-entries`, input)).data.data,
    onSuccess: () => invalidateAfterHourWrite(queryClient),
  })
  const update = useMutation({
    mutationFn: async ({ entryId, input }: { entryId: string; input: HourEntryUpdate }) =>
      (await api.put<ApiResponse<AdminHoursEntryItem>>(`/admin/hour-entries/${entryId}`, input)).data.data,
    onSuccess: (item) => {
      storeHourEntry<AdminMemberHours>(queryClient, { queryKey: ['admin', 'users', id, 'hours'] }, ['items', 'unvalidatedElsewhere'], item)
      storeHourEntry<DeclaredHourEntries>(queryClient, { queryKey: HOUR_ENTRIES_LIST_KEY }, ['entries'], item)
      invalidateAfterHourWrite(queryClient)
    },
    // Heure supprimée, modifiée ou traitée entre-temps : le panneau doit montrer son état actuel.
    onError: (error) => {
      if (hasErrorCode(error, ERROR_CODES.HOUR_ENTRY_NOT_FOUND) || hasErrorCode(error, ERROR_CODES.HOUR_ENTRY_CHANGED)) {
        invalidateAfterHourWrite(queryClient)
      }
    },
  })
  return {
    events: id === null ? [] : events,
    last: id === null ? undefined : last,
    eventsKey,
    ownerName: member?.name ?? null,
    // La révision affichée part avec la saisie : un formulaire périmé n'écrase pas une correction du membre.
    save: (input, editing) =>
      editing
        ? update.mutateAsync({ entryId: editing.id, input: { ...input, revision: editing.revision } })
        : create.mutateAsync(input),
  }
}

/** Supprimer l'heure déclarée d'un membre (route admin) ; relit quelle que soit l'issue. */
export function useDeleteMemberHourEntry() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, revision }: HourEntryRef): Promise<void> => {
      await api.delete(`/admin/hour-entries/${id}`, { params: { revision } })
    },
    onSettled: () => invalidateAfterHourWrite(queryClient),
  })
}
