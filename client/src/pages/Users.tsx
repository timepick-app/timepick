import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AdminLayout } from '@/components/layout/AdminLayout'
import { UserModal } from '@/components/UserModal'
import { DeleteConfirmModal } from '@/components/DeleteConfirmModal'
import { ExportButton, ImportUsersDialog } from '@/components/admin'
import { UsersDataTable } from '@/components/admin/users/UsersDataTable'
import { MemberHoursSheet, type HoursMember } from '@/components/admin/MemberHoursSheet'
import { MemberGroupsDialog } from '@/components/admin/users/MemberGroupsDialog'
import { useUsers, useDeleteUser } from '@/hooks/useUsers'
import { useMemberGroups } from '@/hooks/useMemberGroups'
import { formatFullName } from '@/lib/formatFullName'
import { useDebounce } from '@/hooks/useDebounce'
import { toast } from 'sonner'
import { useAdminAuth } from '@/hooks/useAdminAuth'
import { useAuth } from '@/hooks/useAuth'
import { revokeSessionOnServer } from '@/services/auth.service'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { Button } from '@/components/ui/button'
import { Typography } from '@/components/ui/typography'
import { Badge } from '@/components/ui/badge'
import { UserPlus } from 'lucide-react'
import { MEMBER_GROUP_NONE } from '@timepick/shared'
import type { User, ApiCreateUserInput, ApiUpdateUserInput } from '@/types/user'

export default function Users() {
  const navigate = useNavigate()
  const { isAuthChecked } = useAdminAuth()
  const { user: currentUser, logout } = useAuth()
  useDocumentTitle()

  // User management state
  const [panel, setPanel] = useState<{ mode: 'create' } | { mode: 'view' | 'edit'; user: User } | null>(null)
  const [hoursMember, setHoursMember] = useState<HoursMember | null>(null)
  const [deletingUser, setDeletingUser] = useState<User | null>(null)

  // Search and filter state
  const [searchQuery, setSearchQuery] = useState('')
  const debouncedSearchQuery = useDebounce(searchQuery, 300)
  const [roleFilter, setRoleFilter] = useState<'' | 'user' | 'admin'>('')
  const [groupFilter, setGroupFilter] = useState('')
  const { data: groupsData, isLoadingError: groupsUnavailable } = useMemberGroups()
  const groups = groupsData?.groups ?? []
  // Un groupe supprimé (ou le dernier) ne doit pas continuer à filtrer en silence.
  const groupId =
    groups.some((group) => group.id === groupFilter) || (groupFilter === MEMBER_GROUP_NONE && groups.length > 0)
      ? groupFilter
      : ''
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  // React Query hook
  const {
    users,
    loading: usersLoading,
    error: usersError,
    pagination,
    createUser,
    updateUser,
    refetch,
  } = useUsers({
    page: currentPage,
    limit: pageSize,
    search: debouncedSearchQuery.trim() || undefined,
    role: roleFilter || undefined,
    groupId: groupId || undefined,
  })

  const { mutate: deleteUser, isPending: isDeletingUser } = useDeleteUser()

  // Reset à la page 1 quand un filtre change. Ajustement pendant le rendu plutôt
  // qu'un setState dans un effet : évite le double rendu. (isAuthChecked conserve le
  // comportement d'origine ; les filtres ne changent pas avant l'auth de toute façon.)
  const [prevFilters, setPrevFilters] = useState({ search: debouncedSearchQuery, role: roleFilter, groupId })
  if (
    debouncedSearchQuery !== prevFilters.search ||
    roleFilter !== prevFilters.role ||
    groupId !== prevFilters.groupId
  ) {
    setPrevFilters({ search: debouncedSearchQuery, role: roleFilter, groupId })
    if (isAuthChecked) {
      setCurrentPage(1)
    }
  }

  // Recale la page si elle sort de la plage (suppression vidant la dernière
  // page). Ajustement pendant le rendu, comme le reset de filtre ci-dessus.
  if (pagination && pagination.totalPages >= 1 && currentPage > pagination.totalPages) {
    setCurrentPage(pagination.totalPages)
  }

  const handleCreateUser = async (data: ApiCreateUserInput | ApiUpdateUserInput) => {
    await createUser(data as ApiCreateUserInput)
    toast.success('Membre créé avec succès')
  }

  const handleUpdateUser = async (id: string, data: ApiCreateUserInput | ApiUpdateUserInput) => {
    const response = await updateUser(id, data as ApiUpdateUserInput)

    // Check if self-demotion occurred (response contains selfDemoted flag)
    if (response?.selfDemoted) {
      setPanel(null)
      // Show confirmation toast before logging out
      toast.success('Votre rôle a été modifié. Vous allez être déconnecté...')
      // Small delay to let the toast be seen before logout
      setTimeout(() => {
        // F-085 : révocation serveur avant le nettoyage local (auto-démotion).
        revokeSessionOnServer()
        logout()
        navigate('/', { replace: true })
      }, 1500)
      return
    }

    // Pas de toast : le panneau reste ouvert et la fiche confirme l'enregistrement. Il en couvrirait les boutons.
  }

  const handleDeleteUser = async () => {
    if (!deletingUser) return
    try {
      await new Promise<void>((resolve, reject) => {
        deleteUser(deletingUser.id, {
          onSuccess: () => {
            // Le toast est déjà affiché par useDeleteUser (useUsers.ts ligne 30)
            resolve()
          },
          onError: (err: Error) => reject(err)
        })
      })
      setDeletingUser(null)
    } catch {
      // L'erreur est déjà gérée par le hook useDeleteUser (toast affiché)
    }
  }

  const openProfile = useCallback((user: User) => setPanel({ mode: 'view', user }), [])
  const openHours = useCallback(
    (user: User) => setHoursMember({ id: user.id, name: formatFullName(user.firstName, user.lastName) || user.email }),
    [],
  )
  const openEdit = useCallback((user: User) => setPanel({ mode: 'edit', user }), [])

  const handlePaginationChange = (next: { pageIndex: number; pageSize: number }) => {
    if (next.pageSize !== pageSize) {
      setPageSize(next.pageSize)
      setCurrentPage(1)
    } else {
      setCurrentPage(next.pageIndex + 1)
    }
  }

  if (!isAuthChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-muted/40">
        <Typography color="muted">Chargement...</Typography>
      </div>
    )
  }

  const memberTotal = pagination?.total ?? users.length

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* En-tête de page : actions primaires hors de la data-table (h-9). */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <Badge variant="default">
              {memberTotal} {memberTotal > 1 ? 'membres' : 'membre'}
            </Badge>
            <Typography variant="body-sm" color="muted">
              Gérez les comptes et les accès des membres
            </Typography>
          </div>
          <div className="flex flex-wrap justify-end gap-2 max-sm:[&>button]:flex-1">
            <MemberGroupsDialog />
            <ImportUsersDialog disabled={usersLoading} />
            <ExportButton
              exportType="users"
              filters={{
                search: debouncedSearchQuery.trim() || undefined,
                role: roleFilter || undefined,
                groupId: groupId || undefined,
              }}
              disabled={usersLoading}
            />
            <Button onClick={() => setPanel({ mode: 'create' })}>
              <UserPlus />
              Nouveau membre
            </Button>
          </div>
        </div>

        <UsersDataTable
          users={users}
          pageIndex={currentPage - 1}
          pageSize={pageSize}
          pageCount={pagination?.totalPages ?? 1}
          isLoading={usersLoading}
          error={usersError}
          onRetry={refetch}
          search={searchQuery}
          onSearchChange={setSearchQuery}
          role={roleFilter}
          onRoleChange={setRoleFilter}
          groups={groups}
          groupsUnavailable={groupsUnavailable}
          groupId={groupId}
          onGroupChange={setGroupFilter}
          onPaginationChange={handlePaginationChange}
          onEdit={openEdit}
          onOpen={openProfile}
          onOpenHours={openHours}
          onDelete={setDeletingUser}
          currentUserId={currentUser?.id}
        />

        {/* Modals */}
        {panel && (
          <UserModal
            mode={panel.mode}
            user={panel.mode === 'create' ? undefined : panel.user}
            currentUser={currentUser}
            onSave={panel.mode === 'create' ? handleCreateUser : (data) => handleUpdateUser(panel.user.id, data)}
            onClose={() => setPanel(null)}
          />
        )}
        {/* Seul accès aux heures d'un membre absent du tableau des heures (toutes refusées, par exemple). */}
        <MemberHoursSheet member={hoursMember} exercise={null} onClose={() => setHoursMember(null)} />
        {deletingUser && (
          <DeleteConfirmModal
            user={deletingUser}
            onConfirm={handleDeleteUser}
            onCancel={() => setDeletingUser(null)}
            isLoading={isDeletingUser}
          />
        )}
      </div>
    </AdminLayout>
  )
}
