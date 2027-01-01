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
import { SlotReminder, type SlotIdentity } from '@/components/SlotReminder'

/**
 * Props pour le composant ConfirmCancelDialog
 */
export interface ConfirmCancelDialogProps {
  /** Le dialog est ouvert ou fermé */
  open: boolean
  /** Créneau dont la réservation sera annulée : nommé dans la confirmation. */
  slot: SlotIdentity | null
  /** Callback lorsque l'utilisateur confirme l'annulation */
  onConfirm: () => void
  /** Callback lorsque l'utilisateur annule (ferme le dialog) */
  onCancel: () => void
  /** L'annulation est en cours */
  isCancelling?: boolean
  /** Ouverture à venir (« 19 janvier 2027 à 10:38 ») : d'ici là, le membre ne pourra pas réserver à nouveau. */
  opensAtLabel?: string | null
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
 *   slot={selectedSlot}
 *   onConfirm={() => cancelReservation()}
 *   onCancel={() => setShowDialog(false)}
 *   isCancelling={isPending}
 * />
 */
export function ConfirmCancelDialog({
  open,
  slot,
  onConfirm,
  onCancel,
  isCancelling = false,
  opensAtLabel = null,
}: ConfirmCancelDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(isOpen) => !isOpen && onCancel()}>
      <AlertDialogContent className="sm:max-w-md" data-testid="confirm-cancel-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Confirmer l'annulation</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>Êtes-vous sûr de vouloir annuler cette réservation{'\u00a0'}?</p>
              {slot && <SlotReminder slot={slot} />}
              <p>Votre place sera libérée pour les autres participants.</p>
              {opensAtLabel && (
                <p className="font-medium text-foreground">
                  Vous ne pourrez pas réserver à nouveau avant l'ouverture des inscriptions, le {opensAtLabel}.
                </p>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>

        <AlertDialogFooter>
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
