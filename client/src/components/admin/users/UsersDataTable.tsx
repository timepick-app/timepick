import { useEffect, useMemo, useRef, useState } from 'react'
import {
  type OnChangeFn,
  type PaginationState,
  type RowSelectionState,
  type VisibilityState,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import type { MemberGroup } from '@timepick/shared'
import { Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { DataTableContent, DataTablePagination, DataTableViewOptions } from '@/components/ui/data-table'
import type { User } from '@/types/user'
import { MemberGroupSelect } from './MemberGroupSelect'
import { getUsersColumns, openButtonId } from './usersColumns'
import { UsersBulkActions } from './UsersBulkActions'

const ROLE_ALL = 'all'

export interface UsersDataTableProps {
  users: User[]
  /** Index de page (0-based). */
  pageIndex: number
  pageSize: number
  pageCount: number
  isLoading?: boolean
  /** Message d'erreur de chargement ; rendu dans la table avec « Réessayer ». */
  error?: string | null
  onRetry?: () => void
  search: string
  onSearchChange: (value: string) => void
  role: '' | 'user' | 'admin'
  onRoleChange: (value: '' | 'user' | 'admin') => void
  /** Groupes proposés au filtre ; aucun ⇒ pas de filtre. */
  groups: readonly MemberGroup[]
  /** Chargement des groupes échoué : le filtre le dit au lieu de disparaître. */
  groupsUnavailable?: boolean
  /** Identifiant de groupe, `MEMBER_GROUP_NONE`, ou '' pour tous. */
  groupId: string
  onGroupChange: (value: string) => void
  onPaginationChange: (next: PaginationState) => void
  onEdit: (user: User) => void
  /** Ouvre la fiche : clic sur la ligne, ou bouton du nom. */
  onOpen: (user: User) => void
  onDelete: (user: User) => void
  /** Administrateur connecté, ignoré par la suppression groupée. */
  currentUserId?: string
}

/**
 * Tableau Membres basé sur le DataTable du design system, en mode serveur :
 * recherche / filtre rôle / pagination pilotés par l'API ; sélection multiple
 * (page courante) + suppression en masse + visibilité des colonnes côté client.
 */
export function UsersDataTable({
  users,
  pageIndex,
  pageSize,
  pageCount,
  isLoading = false,
  search,
  onSearchChange,
  role,
  onRoleChange,
  groups,
  groupsUnavailable,
  groupId,
  onGroupChange,
  onPaginationChange,
  onEdit,
  onOpen,
  onDelete,
  error,
  onRetry,
  currentUserId,
}: UsersDataTableProps) {
  const columns = useMemo(
    () => getUsersColumns({ onEdit, onOpen, onDelete, currentUserId }),
    [onEdit, onOpen, onDelete, currentUserId]
  )

  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({})

  const searchRef = useRef<HTMLInputElement>(null)
  const isFiltered = search !== '' || role !== '' || groupId !== ''

  // Les deux boutons ci-dessous disparaissent une fois cliqués : le focus revient à la recherche.
  const clearSearch = () => {
    onSearchChange('')
    searchRef.current?.focus()
  }
  const clearFilters = () => {
    onRoleChange('')
    onGroupChange('')
    clearSearch()
  }

  const pagination: PaginationState = { pageIndex, pageSize }

  const handlePaginationChange: OnChangeFn<PaginationState> = (updater) => {
    const next = typeof updater === 'function' ? updater(pagination) : updater
    onPaginationChange(next)
  }

  const table = useReactTable({
    data: users,
    columns,
    state: { rowSelection, columnVisibility, pagination },
    manualPagination: true,
    pageCount,
    enableRowSelection: true,
    getRowId: (row) => row.id,
    onRowSelectionChange: setRowSelection,
    onColumnVisibilityChange: setColumnVisibility,
    onPaginationChange: handlePaginationChange,
    getCoreRowModel: getCoreRowModel(),
  })

  // La sélection est limitée aux lignes affichées : celles qui sortent de la liste (page,
  // recherche, filtre, suppression) sont décochées, les autres restent cochées.
  useEffect(() => {
    setRowSelection((current) => {
      const kept = users.filter((user) => current[user.id])
      return kept.length === Object.keys(current).length
        ? current
        : Object.fromEntries(kept.map((user) => [user.id, true]))
    })
  }, [users])

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      {/* Barre d'outils */}
      <div className="border-b p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative max-w-sm flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              type="search"
              size="sm"
              // Croix native masquée : le bouton « Effacer la recherche » la remplace.
              className="pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden"
              placeholder="Rechercher par email ou nom..."
              aria-label="Rechercher un membre par email ou nom"
              autoComplete="off"
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
            />
            {search && (
              <Button
                variant="ghost"
                size="icon"
                onClick={clearSearch}
                className="absolute right-1.5 top-1/2 h-6 w-6 -translate-y-1/2 text-muted-foreground"
                aria-label="Effacer la recherche"
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <MemberGroupSelect
              size="sm"
              groups={groups}
              unavailable={groupsUnavailable}
              value={groupId}
              onChange={onGroupChange}
              className="sm:w-48 sm:flex-none"
            />
            <Select
              value={role === '' ? ROLE_ALL : role}
              onValueChange={(value) =>
                onRoleChange(value === ROLE_ALL ? '' : (value as 'user' | 'admin'))
              }
            >
              <SelectTrigger size="sm" className="sm:w-44 sm:flex-none" aria-label="Filtrer par rôle">
                <SelectValue placeholder="Tous les rôles" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ROLE_ALL}>Tous les rôles</SelectItem>
                <SelectItem value="user">Membres</SelectItem>
                <SelectItem value="admin">Administrateurs</SelectItem>
              </SelectContent>
            </Select>
            <Separator orientation="vertical" className="hidden h-6 lg:block" />
            <DataTableViewOptions table={table} />
          </div>
        </div>
      </div>

      {/* Table */}
      <DataTableContent
        table={table}
        columnCount={columns.length}
        isLoading={isLoading}
        error={error || undefined}
        onRetry={onRetry}
        emptyMessage={
          isFiltered ? (
            <div className="flex flex-col items-center gap-3">
              <span className="[overflow-wrap:anywhere]">
                {role === '' && groupId === ''
                  ? `Aucun membre trouvé pour « ${search} ».`
                  : 'Aucun membre ne correspond à ces filtres.'}
              </span>
              {/* Le message vide est en gris atténué : sans couleur propre, le bouton paraîtrait désactivé. */}
              <Button variant="outline" size="sm" className="text-foreground" onClick={clearFilters}>
                Effacer les filtres
              </Button>
            </div>
          ) : (
            'Aucun membre trouvé'
          )
        }
        onRowClick={(user) => {
          document.getElementById(openButtonId(user.id))?.focus({ preventScroll: true })
          onOpen(user)
        }}
      />

      {/* Pagination */}
      <div className="border-t p-3">
        <DataTablePagination table={table} />
      </div>

      <UsersBulkActions table={table} currentUserId={currentUserId} />
    </div>
  )
}
