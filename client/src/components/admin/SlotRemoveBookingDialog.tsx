import { useEffect, useState } from 'react'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { SlotReminder, type SlotIdentity } from '@/components/SlotReminder'
import { useRemoveBooking } from '@/hooks/useAdminBookings'
import { isUnanswered } from '@/lib/apiErrorCode'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'

interface SlotRemoveBookingDialogProps {
  eventId: string
  bookingId: string
  name: string
  /** L'inscription ne figure plus dans la liste relue. */
  gone: boolean
  /** Créneau enregistré, pas la saisie en cours dans le panneau. */
  slot: SlotIdentity
  onClose: () => void
  /** Retrait enregistré, avant la fermeture : la ligne d'origine va disparaître. */
  onRemoved: () => void
  onCloseAutoFocus: (event: Event) => void
}

/** Confirme le retrait d'un inscrit, nommé ainsi que son créneau, et demande s'il faut le prévenir. Monté = ouvert. */
export function SlotRemoveBookingDialog({ eventId, bookingId, name, gone, slot, onClose, onRemoved, onCloseAutoFocus }: SlotRemoveBookingDialogProps) {
  const { mutate: remove, isPending, isPaused, error } = useRemoveBooking(eventId)
  const [notify, setNotify] = useState(true)

  // Réponse perdue mais inscription disparue de la liste : le retrait a bien eu lieu.
  const landed = gone && isUnanswered(error)
  useEffect(() => {
    if (!landed) return
    onRemoved()
    onClose()
    // Les rappels changent à chaque rendu : seul le constat compte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landed])

  return (
    <AlertDialog
      open
      onOpenChange={(next) => {
        if (!next && (!isPending || isPaused)) onClose()
      }}
    >
      <AlertDialogContent className="sm:max-w-md" onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle className="[overflow-wrap:anywhere]">Retirer {name} de ce créneau ?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <SlotReminder slot={slot} />
              <p>
                Sa place sera libérée. L'invitation à l'événement est conservée : une nouvelle inscription reste possible.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex items-center gap-2">
          <Checkbox
            id="slot-remove-notify"
            checked={notify}
            onCheckedChange={(value) => setNotify(value === true)}
            disabled={isPending}
          />
          <label htmlFor="slot-remove-notify" className="cursor-pointer py-1 text-sm">
            Prévenir le membre par e-mail
          </label>
        </div>
        {error && (
          <Banner variant="destructive">
            <BannerDescription>
              {isUnanswered(error)
                ? "Connexion interrompue : le retrait n'est pas confirmé. Vous pouvez réessayer."
                : userFacingErrorMessage(error, "Le retrait a échoué : l'inscription est conservée. Réessayez.")}
            </BannerDescription>
          </Banner>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending && !isPaused}>Fermer</AlertDialogCancel>
          <Button
            type="button"
            variant="outline-destructive"
            disabled={isPending}
            onClick={() =>
              remove(
                { bookingId, notify },
                {
                  onSuccess: () => {
                    onRemoved()
                    onClose()
                  },
                },
              )
            }
          >
            {isPending ? 'Retrait…' : 'Retirer'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
