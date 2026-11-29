import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Exercise, ExerciseInput } from '@timepick/shared'
import { toast } from 'sonner'
import api, { type ApiResponse } from '@/services/api'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'

const EXERCISES_KEY = ['admin', 'exercises'] as const
/** Liste des exercices lue par un membre (Mon agenda). */
export const MY_EXERCISES_KEY = ['me', 'exercises'] as const

// Toutes les mutations relisent la liste en `onSettled`, succès OU échec : un
// 404 EXERCISE_NOT_FOUND (supprimé par un autre admin) retire ainsi la ligne
// périmée au lieu de laisser l'admin répéter une action vouée à échouer. Un
// administrateur peut aussi être membre : son Mon agenda (liste des exercices,
// exercice résolu et total) est relu de même.
function invalidateExerciseReaders(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: EXERCISES_KEY }),
    queryClient.invalidateQueries({ queryKey: MY_EXERCISES_KEY }),
    queryClient.invalidateQueries({ queryKey: ['me', 'slots'] }),
  ])
}

/** Exercices (Paramètres → Exercices), les plus récents d'abord. */
export function useExercises() {
  return useQuery<Exercise[]>({
    queryKey: EXERCISES_KEY,
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<Exercise[]>>('/admin/exercises')
      return data.data
    },
  })
}

/**
 * Exercices lisibles par un membre (`GET /api/me/exercises`, même liste que
 * l'admin) : sélecteur d'exercice de Mon agenda.
 */
export function useMyExercises() {
  return useQuery<Exercise[]>({
    queryKey: MY_EXERCISES_KEY,
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<Exercise[]>>('/me/exercises')
      return data.data
    },
  })
}

/** Création, ou modification quand `id` est fourni. */
export function useSaveExercise() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, input }: { id?: string; input: ExerciseInput }): Promise<Exercise> => {
      const { data } = id
        ? await api.put<ApiResponse<Exercise>>(`/admin/exercises/${id}`, input)
        : await api.post<ApiResponse<Exercise>>('/admin/exercises', input)
      return data.data
    },
    onSettled: () => invalidateExerciseReaders(queryClient),
    onSuccess: (exercise, { id }) => {
      toast.success(id ? `Exercice « ${exercise.name} » modifié` : `Exercice « ${exercise.name} » créé`)
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(
          err,
          "L'enregistrement de l'exercice a échoué. Vos saisies sont toujours à l'écran, réessayez.",
        ),
      )
    },
  })
}

export function useDeleteExercise() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (exercise: Exercise): Promise<void> => {
      await api.delete(`/admin/exercises/${exercise.id}`)
    },
    onSettled: () => invalidateExerciseReaders(queryClient),
    onSuccess: (_data, exercise) => {
      toast.success(`Exercice « ${exercise.name} » supprimé`)
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(err, "La suppression de l'exercice a échoué. Il est toujours enregistré, réessayez."),
      )
    },
  })
}

export function useSetReferenceExercise() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (exercise: Exercise): Promise<Exercise> => {
      const { data } = await api.put<ApiResponse<Exercise>>(`/admin/exercises/${exercise.id}/reference`)
      return data.data
    },
    onSettled: () => invalidateExerciseReaders(queryClient),
    onSuccess: (exercise) => {
      toast.success(`« ${exercise.name} » est désormais l'exercice de référence`)
    },
    onError: (err) => {
      toast.error(
        userFacingErrorMessage(
          err,
          "La désignation de l'exercice de référence a échoué. La référence précédente est inchangée, réessayez.",
        ),
      )
    },
  })
}
