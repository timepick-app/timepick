import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import api from '../services/api'
import { toast } from 'sonner'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { MEMBER_GROUPS_KEY } from '@/hooks/useMemberGroups'
import type { User, UserWithBookings, ApiCreateUserInput, ApiUpdateUserInput, PaginatedUsersResponse, UsersQueryParams, BulkDeleteUsersResult, BulkDeleteSkipReason } from '../types/user'
import { counted } from '@/lib/counted'
import { ofName } from '@/lib/ofName'

/** Libellés FR des raisons d'ignorement renvoyées par bulk-delete. */
const SKIP_REASON_LABELS: Record<BulkDeleteSkipReason, (count: number) => string> = {
  self: () => 'votre compte',
  last_admin: () => 'dernier administrateur',
  not_found: (count) => counted(count, 'introuvable'),
}

/**
 * useDeleteUser Hook
 * Mutation pour supprimer un utilisateur avec gestion des toasts
 * Invalide le cache React Query après suppression et affiche les notifications
 */
export const useDeleteUser = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.delete(`/admin/users/${id}`)
      return res.data as { deletedBookings: number }
    },
    onSuccess: (data) => {
      // Invalider le cache de la liste des utilisateurs
      queryClient.invalidateQueries({ queryKey: ['users'] })
      // Invalider aussi le cache des détails utilisateurs
      queryClient.invalidateQueries({ queryKey: ['user'] })
      queryClient.invalidateQueries({ queryKey: MEMBER_GROUPS_KEY })
      // Ses heures partent avec lui : totaux et nombre à valider.
      queryClient.invalidateQueries({ queryKey: ['admin', 'hours'] })

      // Toast de confirmation avec le nombre de réservations supprimées
      const bookingMsg = data.deletedBookings > 0
        ? ` (${counted(data.deletedBookings, 'réservation supprimée', 'réservations supprimées')})`
        : ''
      toast.success(`Utilisateur supprimé avec succès${bookingMsg}`)
    },
    onError: (err) => {
      toast.error(userFacingErrorMessage(err, "La suppression a échoué. Rien n'a été supprimé, réessayez."))
    }
  })
}

/**
 * « Déconnecter partout » (AD-9) : `POST /admin/users/:id/revoke-sessions` met fin
 * à toutes les sessions du compte. Rien à invalider côté cache : la liste ne
 * montre pas les sessions. Toasts ici, nom passé par l'appelant.
 */
export const useRevokeUserSessions = () =>
  useMutation({
    mutationFn: async ({ id }: { id: string; name: string }) => {
      await api.post(`/admin/users/${id}/revoke-sessions`)
    },
    onSuccess: (_data, { name }) => {
      toast.success(`Sessions ${ofName(name)} fermées sur tous ses appareils.`)
    },
    onError: (err, { name }) => {
      toast.error(userFacingErrorMessage(err, `La déconnexion n'a pas abouti : les sessions ${ofName(name)} restent ouvertes. Réessayez.`))
    },
  })

/**
 * useBulkDeleteUsers Hook
 * Suppression en masse de membres via POST /admin/users/bulk-delete.
 * Le serveur applique les garde-fous (auto-suppression, dernier admin) en mode
 * "skip" : la réponse détaille les supprimés et les ignorés (avec raison).
 */
export const useBulkDeleteUsers = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await api.post('/admin/users/bulk-delete', { ids })
      return res.data as BulkDeleteUsersResult
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['users'] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
      queryClient.invalidateQueries({ queryKey: MEMBER_GROUPS_KEY })
      // Ses heures partent avec lui : totaux et nombre à valider.
      queryClient.invalidateQueries({ queryKey: ['admin', 'hours'] })

      const bookingMsg = data.deletedBookings > 0
        ? ` (${counted(data.deletedBookings, 'réservation supprimée', 'réservations supprimées')})`
        : ''

      // Agrège les ignorés par raison pour un message actionnable (qui / pourquoi).
      const skipDetail = (Object.keys(SKIP_REASON_LABELS) as BulkDeleteSkipReason[])
        .map((reason) => ({
          reason,
          count: data.skipped.filter((s) => s.reason === reason).length,
        }))
        .filter(({ count }) => count > 0)
        .map(({ reason, count }) => SKIP_REASON_LABELS[reason](count))
        .join(', ')
      const skipped = `${counted(data.skipped.length, 'ignoré')} : ${skipDetail}`

      if (data.deleted > 0) {
        toast.success(
          `${counted(data.deleted, 'membre supprimé', 'membres supprimés')}${bookingMsg}` +
            (skipDetail ? ` — ${skipped}` : '')
        )
      } else {
        toast.error(
          skipDetail
            ? `Aucune suppression — ${skipped}`
            : 'Aucune suppression effectuée'
        )
      }
    },
    onError: (err) => {
      toast.error(userFacingErrorMessage(err, "La suppression a échoué. Aucun membre n'a été supprimé, réessayez."))
    }
  })
}

export const userKey = (id: string) => ['user', id] as const

export const fetchUser = async (id: string): Promise<UserWithBookings> =>
  (await api.get<UserWithBookings>(`/admin/users/${id}`)).data

/** Fiche complète d'un membre, réservations comprises. */
export const useUser = (id: string) =>
  useQuery<UserWithBookings>({
    queryKey: userKey(id),
    queryFn: () => fetchUser(id),
  })

/**
 * useUsers Hook
 * Gestion des utilisateurs avec React Query pour TimePick
 * Supporte la pagination, la recherche et le filtrage par rôle côté serveur
 */
export const useUsers = (params: UsersQueryParams = {}) => {
  const queryClient = useQueryClient()

  // Construction des query parameters
  const queryParams = new URLSearchParams()
  if (params.page) queryParams.append('page', params.page.toString())
  if (params.limit) queryParams.append('limit', params.limit.toString())
  if (params.search) queryParams.append('search', params.search)
  if (params.role) queryParams.append('role', params.role)
  if (params.groupId) queryParams.append('groupId', params.groupId)

  const queryString = queryParams.toString()
  const url = `/admin/users${queryString ? `?${queryString}` : ''}`

  // Query key pour le cache React Query
  const queryKey = ['users', params]

  // React Query pour la liste des utilisateurs
  const {
    data: responseData,
    isLoading,
    isLoadingError,
    refetch,
  } = useQuery<PaginatedUsersResponse>({
    queryKey,
    queryFn: async () => {
      const res = await api.get(url)
      return res.data as PaginatedUsersResponse
    },
    // Activé par défaut ; peut être inhibé via params.enabled=false (ex. : gating d'onboarding)
    enabled: params.enabled ?? true,
    // Réessayer 3 fois en cas d'erreur réseau (sauf 404/401/403)
    retry: (failureCount, error) => {
      const err = error as { response?: { status?: number } }
      const status = err.response?.status
      // Ne pas réessayer pour les erreurs client (4xx)
      if (status && status >= 400 && status < 500) return false
      return failureCount < 3
    },
  })

  // Mutation pour créer un utilisateur
  const createMutation = useMutation({
    mutationFn: async (input: ApiCreateUserInput) => {
      const res = await api.post('/admin/users', input)
      return res.data as User
    },
    onSuccess: () => {
      // Invalider le cache pour recharger la liste
      queryClient.invalidateQueries({ queryKey: ['users'] })
    },
    // Échec compris : un groupe supprimé ailleurs disparaît de la fiche, qui peut alors être enregistrée.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: MEMBER_GROUPS_KEY })
    },
  })

  // Mutation pour mettre à jour un utilisateur
  const updateMutation = useMutation({
    mutationFn: async ({ id, input }: { id: string; input: ApiUpdateUserInput }) => {
      const res = await api.put(`/admin/users/${id}`, input)
      // Return full response including selfDemoted flag
      return res.data as User & { selfDemoted?: boolean }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] })
      queryClient.invalidateQueries({ queryKey: ['user'] })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: MEMBER_GROUPS_KEY })
    },
  })

  return {
    users: responseData?.users || [],
    loading: isLoading,
    // Relecture ratée : la liste déjà lue reste affichée, sans erreur.
    error: isLoadingError ? "La liste des membres n'a pas pu être chargée. Vérifiez votre connexion, puis réessayez." : null,
    pagination: responseData?.pagination || null,
    refetch,
    createUser: (input: ApiCreateUserInput) => createMutation.mutateAsync(input),
    updateUser: (id: string, input: ApiUpdateUserInput) =>
      updateMutation.mutateAsync({ id, input }),
  }
}

