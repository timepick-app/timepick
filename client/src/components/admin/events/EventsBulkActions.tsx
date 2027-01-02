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
import { useBulkDeleteEvents } from '@/hooks/useEvents'
import { useHoursImpact } from '@/hooks/useHours'
import type { EventTableRow } from './eventsColumns'
import { counted } from '@/lib/counted'

interface EventsBulkActionsProps {
  table: Table<EventTableRow>
}

/**
 * Barre flottante d'actions groupées du tableau Événements : suppression multiple
 * avec confirmation. Les créneaux et réservations associés sont aussi supprimés.
 */
export function EventsBulkActions({ table }: EventsBulkActionsProps) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const { mutate: bulkDelete, isPending } = useBulkDeleteEvents()

  const selectedRows = table.getFilteredSelectedRowModel().rows
  const count = selectedRows.length
  const hoursImpact = useHoursImpact(
    'eventIds',
    selectedRows.map((row) => row.original.id),
    confirmOpen,
  )

  const handleConfirm = () => {
    const ids = selectedRows.map((row) => row.original.id)
    bulkDelete(ids, {
      onSuccess: (data) => {
        // Ne fermer / réinitialiser que si une suppression a eu lieu.
        if (data.deleted > 0) {
          table.resetRowSelection()
          setConfirmOpen(false)
        }
      },
    })
  }

  return (
    <>
      <DataTableBulkActions table={table} entityName="événement">
        <Button
          variant="destructive"
          size="sm"
          onClick={() => setConfirmOpen(true)}
        >
          <Trash2 className="h-4 w-4" />
          Supprimer
        </Button>
      </DataTableBulkActions>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer {counted(count, 'événement')} ?</AlertDialogTitle>
            <AlertDialogDescription>
              Cette action est irréversible : les créneaux et réservations associés
              seront aussi supprimés. Les membres inscrits à un créneau à venir seront
              prévenus par e-mail.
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
