import { useState } from 'react'
import type { Table } from '@tanstack/react-table'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { DataTableBulkActions } from '@/components/ui/data-table'
import { HoursImpactWarning } from '@/components/admin/HoursImpactWarning'
import { useHoursImpact } from '@/hooks/useHours'
import { useBulkDeleteUsers } from '@/hooks/useUsers'
import { counted } from '@/lib/counted'
import type { User } from '@/types/user'
import { BulkGroupDialog } from './BulkGroupDialog'

interface UsersBulkActionsProps {
  table: Table<User>
  /** Administrateur connecté : le serveur l'ignore dans une suppression groupée. */
  currentUserId?: string
}

/**
 * Barre flottante d'actions groupées du tableau Membres : suppression multiple
 * avec confirmation. La portée de sélection est la page courante.
 */
export function UsersBulkActions({ table, currentUserId }: UsersBulkActionsProps) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const { mutate: bulkDelete, isPending } = useBulkDeleteUsers()

  const selectedRows = table.getFilteredSelectedRowModel().rows
  const count = selectedRows.length
  // Les heures avertissent sur les comptes réellement supprimés : le compte
  // connecté est ignoré par le serveur. Lui écarté, il reste un administrateur,
  // donc la garde « dernier administrateur » n'en écarte aucun autre.
  const hoursImpact = useHoursImpact(
    'userIds',
    selectedRows.map((row) => row.original.id).filter((id) => id !== currentUserId),
    confirmOpen,
  )

  const handleConfirm = () => {
    const ids = selectedRows.map((row) => row.original.id)
    bulkDelete(ids, {
      onSuccess: (data) => {
        // Ne fermer / réinitialiser que si une suppression a eu lieu ; sinon
        // (tout ignoré) laisser l'utilisateur corriger sa sélection.
        if (data.deleted > 0) {
          table.resetRowSelection()
          setConfirmOpen(false)
        }
      },
    })
  }

  return (
    <>
      <DataTableBulkActions table={table} entityName="membre">
        <Button
          variant="destructive"
          size="sm"
          onClick={() => setConfirmOpen(true)}
        >
          <Trash2 className="h-4 w-4" />
          Supprimer
        </Button>
        <BulkGroupDialog userIds={selectedRows.map((row) => row.original.id)} />
      </DataTableBulkActions>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer {counted(count, 'membre')} ?</AlertDialogTitle>
            <AlertDialogDescription>
              Cette action est irréversible : les réservations associées seront
              aussi supprimées. Votre propre compte et le dernier administrateur
              ne peuvent pas être supprimés et seront ignorés.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <HoursImpactWarning {...hoursImpact} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={isPending || hoursImpact.isChecking}
              onClick={(event) => {
                event.preventDefault()
                handleConfirm()
              }}
            >
              {isPending ? 'Suppression…' : 'Supprimer'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
