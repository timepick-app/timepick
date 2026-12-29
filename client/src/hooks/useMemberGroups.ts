import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { ERROR_CODES, type MemberGroup, type MemberGroupsOverview } from '@timepick/shared'
import { toast } from 'sonner'
import api, { type ApiResponse } from '@/services/api'
import { hasErrorCode } from '@/lib/apiErrorCode'

export const MEMBER_GROUPS_KEY = ['admin', 'member-groups'] as const

/** Refus `409 MEMBER_GROUP_NAME_TAKEN` : affiché sous le champ Nom, pas en toast (R7). */
export const isMemberGroupNameTaken = (err: unknown): boolean => hasErrorCode(err, ERROR_CODES.MEMBER_GROUP_NAME_TAKEN)

/** Groupes de membres (triés par nom, avec leur nombre de membres) et réglage de visibilité. */
export function useMemberGroups() {
  return useQuery<MemberGroupsOverview>({
    queryKey: MEMBER_GROUPS_KEY,
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<MemberGroupsOverview>>('/admin/member-groups')
      return data.data
    },
  })
}

/** Reporte une écriture réussie sans attendre le rechargement : l'écran ne repasse pas par l'ancien état. */
function patchOverview(queryClient: QueryClient, patch: (current: MemberGroupsOverview) => MemberGroupsOverview): void {
  queryClient.setQueryData<MemberGroupsOverview>(MEMBER_GROUPS_KEY, (current) => current && patch(current))
}

/**
 * Après toute écriture, succès ou échec : les groupes, les membres qui les
 * portent, et le profil de l'administrateur, membre lui aussi.
 */
function invalidateMemberGroups(queryClient: QueryClient): void {
  for (const queryKey of [MEMBER_GROUPS_KEY, ['users'], ['user'], ['me', 'profile']]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}

/*
 * Aucune écriture ci-dessous n'annonce son échec : elles partent toutes d'une
 * fenêtre qui reste ouverte, et c'est elle qui l'affiche (R15).
 */

/** Création, ou renommage quand `id` est fourni. */
export function useSaveMemberGroup() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: MEMBER_GROUPS_KEY,
    mutationFn: async ({ id, name }: { id?: string; name: string }): Promise<MemberGroup> => {
      const { data } = id
        ? await api.put<ApiResponse<MemberGroup>>(`/admin/member-groups/${id}`, { name })
        : await api.post<ApiResponse<MemberGroup>>('/admin/member-groups', { name })
      return data.data
    },
    onSettled: () => invalidateMemberGroups(queryClient),
    onSuccess: (group, { id }) => {
      if (id) {
        patchOverview(queryClient, (current) => ({
          ...current,
          groups: current.groups.map((g) => (g.id === id ? { ...g, name: group.name } : g)),
        }))
      }
      toast.success(id ? `Groupe renommé en « ${group.name} »` : `Groupe « ${group.name} » créé`)
    },
  })
}

export function useDeleteMemberGroup() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: MEMBER_GROUPS_KEY,
    mutationFn: async (group: MemberGroup): Promise<void> => {
      await api.delete(`/admin/member-groups/${group.id}`)
    },
    onSettled: () => invalidateMemberGroups(queryClient),
    onSuccess: (_data, group) => {
      patchOverview(queryClient, (current) => ({
        ...current,
        groups: current.groups.filter((g) => g.id !== group.id),
      }))
      toast.success(`Groupe « ${group.name} » supprimé`)
    },
  })
}

/** Ajoute les membres au groupe, ou les en retire. */
export function useChangeMemberGroupMembers() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: MEMBER_GROUPS_KEY,
    mutationFn: async ({ group, userIds, action }: { group: MemberGroup; userIds: string[]; action: 'add' | 'remove' }) => {
      const suffix = action === 'remove' ? '/remove' : ''
      const { data } = await api.post<ApiResponse<{ changed: number }>>(
        `/admin/member-groups/${group.id}/members${suffix}`,
        { userIds },
      )
      return data.data.changed
    },
    onSettled: () => invalidateMemberGroups(queryClient),
    onSuccess: (changed, { group, action }) => {
      const members = changed > 1 ? `${changed} membres` : '1 membre'
      const done = changed > 1 ? 's' : ''
      if (action === 'add') {
        if (changed > 0) toast.success(`${members} ajouté${done} au groupe « ${group.name} »`)
        else toast.info(`Rien à changer : la sélection est déjà dans le groupe « ${group.name} »`)
      } else {
        if (changed > 0) toast.success(`${members} retiré${done} du groupe « ${group.name} »`)
        else toast.info(`Rien à changer : la sélection n'est pas dans le groupe « ${group.name} »`)
      }
    },
  })
}

/** Les membres voient-ils leurs propres groupes ? */
export function useSetMemberGroupsVisibility() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: MEMBER_GROUPS_KEY,
    mutationFn: async (visibleToMembers: boolean): Promise<void> => {
      await api.put('/admin/member-groups/visibility', { visibleToMembers })
    },
    onSettled: () => invalidateMemberGroups(queryClient),
    onSuccess: (_data, visible) => {
      patchOverview(queryClient, (current) => ({ ...current, visibleToMembers: visible }))
      toast.success(visible ? 'Chaque membre voit ses groupes' : 'Les membres ne voient plus leurs groupes')
    },
  })
}
