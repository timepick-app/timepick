import { useRef, useState } from 'react'
import { MoreHorizontal, Pencil, Eye, Trash2, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { formatFullName } from '@/lib/formatFullName'
import { useRevokeUserSessions } from '@/hooks/useUsers'
import type { User } from '@/types/user'

interface UsersRowActionsProps {
  user: User
  /** Ligne de l'administrateur connecté : pas de « Déconnecter partout » (sa « Déconnexion » le fait déjà). */
  isCurrentUser: boolean
  onEdit: (user: User) => void
  onViewDetails: (userId: string) => void
  onDelete: (user: User) => void
}

/**
 * Menu d'actions par ligne (•••) du tableau Membres. « Déconnecter partout »
 * (AD-9) ouvre sa confirmation une fois le menu refermé et le focus rendu à son
 * bouton, qui le récupère à la fermeture de la confirmation.
 */
export function UsersRowActions({
  user,
  isCurrentUser,
  onEdit,
  onViewDetails,
  onDelete,
}: UsersRowActionsProps) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const action = useRef<(() => void) | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const revoke = useRevokeUserSessions()
  const name = formatFullName(user.firstName, user.lastName) || user.email

  const confirmRevoke = () => {
    revoke.mutate({ id: user.id, name }, { onSuccess: () => setConfirmOpen(false) })
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={triggerRef} variant="ghost" size="icon-sm" aria-label="Actions du membre">
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            const run = action.current
            action.current = null
            if (!run) return
            event.preventDefault()
            triggerRef.current?.focus()
            run()
          }}
        >
          <DropdownMenuItem onClick={() => onEdit(user)}>
            <Pencil className="mr-2 h-4 w-4" />
            Modifier
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onViewDetails(user.id)}>
            <Eye className="mr-2 h-4 w-4" />
            Détails
          </DropdownMenuItem>
          {!isCurrentUser && (
            <DropdownMenuItem onSelect={() => (action.current = () => setConfirmOpen(true))}>
              <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
              Déconnecter partout
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onClick={() => onDelete(user)}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Supprimer
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !revoke.isPending && setConfirmOpen(open)}>
        <AlertDialogContent
          className="sm:max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            triggerRef.current?.focus()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Déconnecter {name} partout ?</AlertDialogTitle>
            <AlertDialogDescription>
              Toutes ses sessions ouvertes prennent fin, sur tous ses appareils. Il lui faudra un nouveau lien de
              connexion par e-mail. Son compte, ses réservations et ses heures ne changent pas.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="max-sm:[&>button]:flex-1">
            <AlertDialogCancel disabled={revoke.isPending}>Annuler</AlertDialogCancel>
            <Button variant="outline-destructive" onClick={confirmRevoke} disabled={revoke.isPending}>
              {revoke.isPending ? 'Déconnexion…' : 'Déconnecter partout'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
