import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient, type QueryFilters } from '@tanstack/react-query'
import type { AxiosError } from 'axios'
import {
  ERROR_CODES,
  type AdminHoursEntryItem,
  type Exercise,
  type HourEntryInput,
  type HourEntryRef,
  type HourEntryUpdate,
  type HourType,
  type LastHourEntry,
  type MyHours,
  type MyHoursEntryItem,
} from '@timepick/shared'
import type { QueryKey } from '@tanstack/react-query'
import api, { type ApiResponse } from '@/services/api'
import { hasErrorCode } from '@/lib/apiErrorCode'
import { MY_EXERCISES_KEY } from '@/hooks/useExercises'
import { useMyEvents } from '@/hooks/useMyEvents'
import type { MemberEvent } from '@/types/member'
import { formatIsoDay } from '@/lib/datetime'

/**
 * useMyHours — heures du membre connecté sur un exercice, par type (AD-5) :
 * `GET /api/me/hours?exerciseId=` (Mon agenda, Mes heures).
 *
 * - `exerciseId` absent : le serveur résout l'exercice de référence, ou tout
 *   depuis le début s'il n'y en a aucune (`exercise: null`).
 * - Clé `['me', 'hours', exerciseId | 'reference']` : l'invalidation par
 *   préfixe `['me', 'hours']` (écriture d'heure, de type, présence) atteint
 *   tous les exercices.
 * - `placeholderData: keepPreviousData` : au changement d'exercice, l'écran
 *   garde l'ancien contenu ; la page lit `isPlaceholderData` pour ne pas
 *   l'afficher comme celui du nouvel exercice.
 * - `retry` : exclut le 401 (déconnexion par l'intercepteur) et le 404
 *   (exercice inconnu : réessayer ne le fera pas réapparaître).
 */
export function useMyHours(exerciseId?: string) {
  return useQuery<MyHours>({
    queryKey: ['me', 'hours', exerciseId ?? 'reference'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<MyHours>>('/me/hours', {
        params: exerciseId ? { exerciseId } : undefined,
      })
      return data.data
    },
    placeholderData: keepPreviousData,
    retry: (failureCount, error) => {
      const status = (error as AxiosError).response?.status
      return failureCount < 3 && status !== 401 && status !== 404
    },
  })
}

/** Paramètre d'URL de l'exercice choisi (Mon agenda, Mes heures). */
export const EXERCISE_PARAM = 'exerciseId'

/** L'exercice demandé n'existe pas (supprimé, ou lien périmé). */
function isExerciseNotFound(error: unknown): boolean {
  return (error as AxiosError | null)?.response?.status === 404 && hasErrorCode(error, ERROR_CODES.EXERCISE_NOT_FOUND)
}

/** Période couverte par les heures affichées : dates de l'exercice, ou « Depuis le début ». */
export function exercisePeriod(exercise: Exercise | null): string {
  return exercise ? `Du ${formatIsoDay(exercise.startsOn)} au ${formatIsoDay(exercise.endsOn)}` : 'Depuis le début'
}

/**
 * Heures du membre pour l'exercice choisi dans l'URL (`?exerciseId=`, AD-9) :
 * sans choix, la référence ; sans référence, depuis le début. Même requête (et
 * même cache) pour la page et le sélecteur.
 *
 * `redirectGone` : un seul appelant par écran (la page) ramène l'URL à la
 * résolution par défaut quand l'exercice demandé n'existe plus, et relit la
 * liste des exercices pour que le sélecteur ne le propose plus.
 *
 * `isLoading` couvre aussi le changement d'exercice (`isPlaceholderData`) : les
 * données de l'exercice précédent ne s'affichent jamais comme celles du nouveau.
 */
export function useMemberHours({ redirectGone = false }: { redirectGone?: boolean } = {}) {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  // `||` et non `??` : `?exerciseId=` vide vaut absent (le serveur résout la référence).
  const requestedId = searchParams.get(EXERCISE_PARAM) || undefined
  const query = useMyHours(requestedId)
  const exerciseGone = requestedId !== undefined && isExerciseNotFound(query.error)

  useEffect(() => {
    if (!redirectGone || !exerciseGone) return
    void queryClient.invalidateQueries({ queryKey: MY_EXERCISES_KEY })
    setSearchParams(
      (params) => {
        params.delete(EXERCISE_PARAM)
        return params
      },
      { replace: true },
    )
  }, [redirectGone, exerciseGone, queryClient, setSearchParams])

  const isLoading = query.isPending || query.isPlaceholderData || exerciseGone
  return {
    requestedId,
    data: isLoading ? undefined : query.data,
    isLoading,
    isError: query.isError && !exerciseGone,
  }
}

/**
 * Les déclarations du membre attendent-elles une validation ? `undefined` tant
 * que le serveur n'a pas répondu : ne rien affirmer dans ce cas.
 */
export function useHourValidationRequired(): boolean | undefined {
  return useMyHours().data?.validationRequired
}

/** Types d'heures du formulaire de déclaration, quel que soit l'exercice affiché (AD-5). */
export const MY_HOUR_TYPES_KEY = ['me', 'hour-types'] as const

export function useMyHourTypes() {
  return useQuery<HourType[]>({
    queryKey: MY_HOUR_TYPES_KEY,
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<HourType[]>>('/me/hour-types')
      return data.data
    },
    // Toujours relue au retour sur l'onglet (refetchOnWindowFocus) : un type supprimé
    // dans un autre onglet disparaît du formulaire ouvert sans attendre un refus d'écriture.
    staleTime: 0,
  })
}

const LAST_HOUR_ENTRY_KEY = ['me', 'hour-entries', 'last'] as const

/** Type et durée de la dernière heure déclarée par le membre : valeurs par défaut du formulaire (P3). */
export function useLastHourEntry() {
  return useQuery<LastHourEntry | null>({
    queryKey: LAST_HOUR_ENTRY_KEY,
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<LastHourEntry | null>>('/me/hour-entries/last')
      return data.data
    },
  })
}

/**
 * Après toute écriture d'heure (création, modification, suppression), relit ce
 * qui en dépend : heures du membre (tous exercices), dernière déclaration,
 * tableau et détail admin, et le nombre d'heures déclarées de chaque type
 * (Paramètres → Heures).
 */
export function invalidateAfterHourWrite(queryClient: QueryClient): void {
  for (const queryKey of [['me', 'hours'], LAST_HOUR_ENTRY_KEY, ['admin', 'hours'], ['admin', 'users'], ['admin', 'hour-types']]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}

/**
 * Range l'heure rendue par une modification dans les listes déjà lues, sans
 * attendre leur relecture : rouverte aussitôt, elle partirait sinon avec son
 * ancienne révision et serait refusée. `filters` : lectures visées ; `lists` : leurs champs à mettre à jour.
 */
export function storeHourEntry<T extends object>(
  queryClient: QueryClient,
  filters: QueryFilters,
  lists: readonly (keyof T)[],
  item: { id: string },
): void {
  queryClient.setQueriesData<T>(filters, (data) => {
    if (!data) return data
    const next = { ...data }
    for (const key of lists) {
      next[key] = (data[key] as { id: string }[]).map((row) => (row.id === item.id ? { ...row, ...item } : row)) as T[typeof key]
    }
    return next
  })
}

/** Déclarer une heure. Les messages sont l'affaire du formulaire (champ en cause ou toast). */
export function useCreateHourEntry() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: HourEntryInput): Promise<MyHoursEntryItem> => {
      const { data } = await api.post<ApiResponse<MyHoursEntryItem>>('/me/hour-entries', input)
      return data.data
    },
    onSuccess: () => invalidateAfterHourWrite(queryClient),
  })
}

/**
 * Modifier une heure déclarée du membre ; mêmes relectures que la création,
 * aussi quand l'heure a été supprimée, modifiée ou traitée entre-temps.
 */
export function useUpdateHourEntry() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: HourEntryUpdate }): Promise<MyHoursEntryItem> => {
      const { data } = await api.put<ApiResponse<MyHoursEntryItem>>(`/me/hour-entries/${id}`, input)
      return data.data
    },
    onSuccess: (item) => {
      storeHourEntry<MyHours>(queryClient, { queryKey: ['me', 'hours'] }, ['items', 'unvalidatedEntries'], item)
      invalidateAfterHourWrite(queryClient)
    },
    // L'écran doit montrer son état actuel.
    onError: (error) => {
      if (hasErrorCode(error, ERROR_CODES.HOUR_ENTRY_NOT_FOUND) || hasErrorCode(error, ERROR_CODES.HOUR_ENTRY_CHANGED)) {
        invalidateAfterHourWrite(queryClient)
      }
    },
  })
}

/**
 * Supprimer une heure déclarée du membre. Relit les heures quelle que soit
 * l'issue : après un succès ou un 404 la ligne disparaît de l'écran, après un
 * autre échec l'écran montre l'état réel du serveur. La révision affichée part
 * avec la demande : on ne supprime pas une version jamais vue.
 */
export function useDeleteHourEntry() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, revision }: HourEntryRef): Promise<void> => {
      await api.delete(`/me/hour-entries/${id}`, { params: { revision } })
    },
    onSettled: () => invalidateAfterHourWrite(queryClient),
  })
}

/**
 * Ce que le formulaire de déclaration lit et écrit pour UN membre : le membre
 * connecté (`useMyHourEntrySource`) ou celui dont un administrateur gère les
 * heures (`useMemberHourEntrySource`, `useHours.ts`).
 */
export interface HourEntrySource<E extends MyHoursEntryItem | AdminHoursEntryItem = MyHoursEntryItem> {
  /** Événements proposés au champ Événement : ceux du membre concerné. */
  events: readonly MemberEvent[]
  /** Dernière déclaration du membre lui-même (valeurs par défaut, P3). */
  last: LastHourEntry | null | undefined
  /** Relue après un refus `EVENT_NOT_ATTACHABLE`. */
  eventsKey: QueryKey
  /** `null` : le membre lui-même (« vos heures ») ; sinon son nom (phrases côté admin). */
  ownerName: string | null
  /** Crée, ou modifie `editing` (l'heure telle qu'affichée) ; rejette avec l'erreur axios. */
  save: (input: HourEntryInput, editing?: E) => Promise<Pick<E, 'hourTypeId' | 'durationMinutes' | 'status'>>
}

/** Source du formulaire dans l'espace membre : le membre connecté. */
export function useMyHourEntrySource(): HourEntrySource {
  const { data: events = [] } = useMyEvents()
  const { data: last } = useLastHourEntry()
  const create = useCreateHourEntry()
  const update = useUpdateHourEntry()
  return {
    events,
    last,
    eventsKey: ['me', 'events'],
    ownerName: null,
    // La révision affichée part avec la saisie : une page restée ouverte n'écrase pas la correction d'un administrateur.
    save: (input, editing) =>
      editing
        ? update.mutateAsync({ id: editing.id, input: { ...input, revision: editing.revision } })
        : create.mutateAsync(input),
  }
}
