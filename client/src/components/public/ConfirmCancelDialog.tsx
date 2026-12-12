import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

/**
 * Props pour le composant ConfirmCancelDialog
 */
export interface ConfirmCancelDialogProps {
  /** Le dialog est ouvert ou fermé */
  open: boolean
  /** Callback lorsque l'utilisateur confirme l'annulation */
  onConfirm: () => void
  /** Callback lorsque l'utilisateur annule (ferme le dialog) */
  onCancel: () => void
  /** L'annulation est en cours */
  isCancelling?: boolean
}

/**
 * Dialog de confirmation pour annuler une réservation
 *
 * AC5: Affiche une dialog de confirmation :
 * "Êtes-vous sûr de vouloir annuler cette réservation ?"
 *
 * AC7: Message informatif sur la libération de place
 *
 * Features:
 * - Bouton "Non, garder ma réservation" (outline)
 * - Bouton "Oui, annuler" (destructive)
 * - État de chargement pendant l'annulation
 *
 * @example
 * <ConfirmCancelDialog
 *   open={showDialog}
 *   onConfirm={() => cancelReservation()}
 *   onCancel={() => setShowDialog(false)}
 *   isCancelling={isPending}
 * />
 */
export function ConfirmCancelDialog({
  open,
  onConfirm,
  onCancel,
  isCancelling = false,
}: ConfirmCancelDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(isOpen) => !isOpen && onCancel()}>
      <AlertDialogContent className="sm:max-w-md" data-testid="confirm-cancel-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Confirmer l'annulation</AlertDialogTitle>
          <AlertDialogDescription>
            Êtes-vous sûr de vouloir annuler cette réservation ?
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="py-4">
          <p className="text-sm text-gray-600">
            Votre place sera libérée pour les autres participants.
          </p>
        </div>

        <AlertDialogFooter className="gap-2 sm:gap-0">
          <AlertDialogCancel disabled={isCancelling} data-testid="cancel-dialog-keep-button">
            Non, garder ma réservation
          </AlertDialogCancel>
          <Button
            variant="outline-destructive"
            onClick={onConfirm}
            disabled={isCancelling}
            data-testid="cancel-dialog-confirm-button"
          >
            {isCancelling ? 'Annulation...' : 'Oui, annuler'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
