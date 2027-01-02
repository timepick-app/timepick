import { isValid } from 'date-fns'
import { formatOrgInstant } from '@/lib/orgTime'
import type { ColumnDef } from '@tanstack/react-table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { formatFullName } from '@/lib/formatFullName'
import { ofName } from '@/lib/ofName'
import type { User } from '@/types/user'
import { GroupNames } from './GroupNames'
import { UsersRowActions } from './UsersRowActions'

/** Bouton qui ouvre la fiche : il retrouve le focus à sa fermeture. */
export const openButtonId = (userId: string) => `open-user-${userId}`

interface UsersColumnsHandlers {
  onEdit: (user: User) => void
  onOpen: (user: User) => void
  onOpenHours: (user: User) => void
  onDelete: (user: User) => void
  /** Administrateur connecté : sa ligne n'offre pas « Déconnecter partout ». */
  currentUserId?: string
}

const RoleBadge = ({ role }: Pick<User, 'role'>) =>
  role === 'admin' ? (
    <Badge variant="default" size="sm">Admin</Badge>
  ) : (
    <Badge variant="success" size="sm">Membre</Badge>
  )

/**
 * Colonnes du tableau Membres. Tri non activé (la liste est triée côté serveur).
 * `meta.className` porte la responsivité (colonnes secondaires masquées sous md/lg)
 * et est appliquée à la fois sur l'en-tête et les cellules.
 */
export function getUsersColumns({
  onEdit,
  onOpen,
  onOpenHours,
  onDelete,
  currentUserId,
}: UsersColumnsHandlers): ColumnDef<User>[] {
  return [
    {
      id: 'select',
      header: ({ table }) => (
        <Checkbox
          checked={
            table.getIsAllPageRowsSelected() ||
            (table.getIsSomePageRowsSelected() && 'indeterminate')
          }
          onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
          aria-label="Tout sélectionner"
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          checked={row.getIsSelected()}
          onCheckedChange={(value) => row.toggleSelected(!!value)}
          aria-label="Sélectionner la ligne"
        />
      ),
      enableSorting: false,
      enableHiding: false,
      meta: { className: 'w-10' },
    },
    {
      accessorKey: 'email',
      header: 'E-mail',
      cell: ({ row }) => (
        <span className="font-medium">{row.original.email}</span>
      ),
      meta: { label: 'E-mail', className: 'hidden md:table-cell' },
      enableHiding: false,
    },
    {
      id: 'name',
      header: 'Nom',
      accessorFn: (user) => formatFullName(user.firstName, user.lastName) || '-',
      // Bouton focalisable : la fiche s'ouvre au clavier (le clic sur la ligne en est le raccourci souris).
      // Sous md, les colonnes Email, Rôle et Groupes sont masquées : le nom porte l'essentiel des trois.
      cell: ({ row, getValue }) => (
        <>
          <Button
            id={openButtonId(row.original.id)}
            variant="link"
            size="sm"
            className="h-auto min-h-6 whitespace-normal p-0 text-left font-medium"
            aria-label={`Ouvrir la fiche ${ofName(formatFullName(row.original.firstName, row.original.lastName) || row.original.email)}`}
            onClick={() => onOpen(row.original)}
          >
            {getValue<string>()}
          </Button>
          <div className="space-y-1 text-xs md:hidden">
            <div className="text-muted-foreground [overflow-wrap:anywhere]">{row.original.email}</div>
            {row.original.role === 'admin' && <RoleBadge role="admin" />}
            {row.original.groups && row.original.groups.length > 0 && (
              <GroupNames groups={row.original.groups} all={row.getValue<string>('groups')} />
            )}
          </div>
        </>
      ),
      meta: { label: 'Nom' },
      enableHiding: false,
    },
    {
      accessorKey: 'role',
      header: 'Rôle',
      cell: ({ row }) => <RoleBadge role={row.original.role} />,
      meta: { label: 'Rôle', className: 'hidden md:table-cell' },
    },
    {
      id: 'groups',
      header: 'Groupes',
      accessorFn: (user) => user.groups?.map((group) => group.name).join(', ') || '—',
      cell: ({ row, getValue }) => <GroupNames groups={row.original.groups ?? []} all={getValue<string>()} />,
      meta: { label: 'Groupes', className: 'hidden md:table-cell' },
    },
    {
      accessorKey: 'bookingCount',
      header: 'Réservations',
      cell: ({ row }) => (
        <span className="text-muted-foreground">{row.original.bookingCount ?? 0}</span>
      ),
      meta: { label: 'Réservations', className: 'hidden lg:table-cell' },
    },
    {
      accessorKey: 'createdAt',
      header: 'Inscrit le',
      cell: ({ row }) => {
        const createdAt = row.original.createdAt
        return (
          <span className="text-muted-foreground">
            {isValid(new Date(createdAt)) ? formatOrgInstant(createdAt, 'dd/MM/yyyy') : '—'}
          </span>
        )
      },
      // De lg à xl, la barre latérale reprend la place : la date cède la sienne aux groupes.
      meta: { label: 'Inscrit le', className: 'hidden md:table-cell lg:hidden xl:table-cell' },
    },
    {
      id: 'actions',
      cell: ({ row }) => (
        <UsersRowActions
          user={row.original}
          isCurrentUser={row.original.id === currentUserId}
          onEdit={onEdit}
          onOpen={onOpen}
          onOpenHours={onOpenHours}
          onDelete={onDelete}
        />
      ),
      meta: { className: 'w-12 text-right' },
    },
  ]
}
