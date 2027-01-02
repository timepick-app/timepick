import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog'
import { HoursImpactWarning } from '@/components/admin/HoursImpactWarning'
import { useHoursImpact } from '@/hooks/useHours'
import type { User } from '../types/user'
import { counted } from '@/lib/counted'
import { formatFullName } from '@/lib/formatFullName'

export interface DeleteConfirmModalProps {
  user: User
  onConfirm: () => Promise<void>
  onCancel: () => void
  isLoading?: boolean
}

export const DeleteConfirmModal = ({ user, onConfirm, onCancel, isLoading = false }: DeleteConfirmModalProps) => {
  const [loading, setLoading] = useState(false)
  // Monté seulement quand un membre est à supprimer : le dialogue est ouvert.
  const hoursImpact = useHoursImpact('userIds', [user.id], true)

  const handleConfirm = async () => {
    setLoading(true)
    try {
      await onConfirm()
    } catch {
      // Échec déjà signalé à l'utilisateur par le toast du hook (useDeleteUser.onError).
      // On l'avale ici pour éviter une rejection non gérée ; le modal reste ouvert
      // (le parent ne clear deletingUser que sur succès) pour permettre un nouvel essai.
    } finally {
      setLoading(false)
    }
  }

  // Sync loading state with parent prop
  const isCurrentlyLoading = loading || isLoading
  const name = formatFullName(user.firstName, user.lastName)

  return (
    <AlertDialog open onOpenChange={(o) => { if (!o) onCancel() }}>
      <AlertDialogContent
        className="sm:max-w-md"
        onEscapeKeyDown={(e) => { if (isCurrentlyLoading) e.preventDefault() }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Confirmer la suppression</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>
                Êtes-vous sûr de vouloir supprimer le membre{' '}
                {name && (
                  <>
                    <span className="font-semibold text-foreground">{name}</span>,{' '}
                  </>
                )}
                <span className="font-semibold text-foreground [overflow-wrap:anywhere]">{user.email}</span> ?
              </p>
              {user.bookingCount ? (
                <p>
                  Ce membre a{' '}
                  {counted(
                    user.bookingCount,
                    'réservation, qui sera également supprimée',
                    'réservations, qui seront également supprimées',
                  )}
                  .
                </p>
              ) : null}
              <p>Cette action est irréversible.</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <HoursImpactWarning {...hoursImpact} />

        <AlertDialogFooter>
          <AlertDialogCancel disabled={isCurrentlyLoading}>Fermer</AlertDialogCancel>
          <Button
            variant="outline-destructive"
            onClick={handleConfirm}
            disabled={isCurrentlyLoading || hoursImpact.isChecking}
          >
            {isCurrentlyLoading ? 'Suppression...' : 'Supprimer'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
