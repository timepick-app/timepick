import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Banner, BannerDescription, BannerTitle } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { AlertTriangle } from 'lucide-react'
import type { Event } from '@/hooks/useEvents'
import { HoursImpactWarning } from '@/components/admin/HoursImpactWarning'
import { useHoursImpact } from '@/hooks/useHours'

interface EventDeleteDialogProps {
  event: Event | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (eventId: string) => void
  isDeleting?: boolean
}

/**
 * EventDeleteDialog Component
 *
 * Dialog de confirmation pour supprimer un événement
 * - Affiche un message d'avertissement avec le nom de l'événement
 * - Avertit sur la suppression en cascade (créneaux + réservations)
 * - Bouton de suppression destructif
 * - Gestion de l'état de chargement pendant la suppression
 *
 * Note: La gestion des erreurs est assurée par le hook useDeleteEvent (toast notifications),
 * ce composant ne gère que l'état local d'ouverture/fermeture de la dialog.
 *
 * AC2: Message "Êtes-vous sûr de vouloir supprimer l'événement [Nom] ?" avec avertissement
 * AC4: Bouton « Fermer » ferme la dialog sans supprimer
 */
export function EventDeleteDialog({
  event,
  open,
  onOpenChange,
  onConfirm,
  isDeleting = false,
}: EventDeleteDialogProps) {
  const hoursImpact = useHoursImpact('eventIds', event ? [event.id] : [], open)

  const handleConfirm = async () => {
    if (!event) return
    try {
      await onConfirm(event.id)
      // Fermer la dialog uniquement après succès
      onOpenChange(false)
    } catch {
      // Ne pas fermer en cas d'erreur - le hook useDeleteEvent gère le toast d'erreur
    }
  }

  // Empêcher la fermeture pendant la suppression (overlay clic, ESC)
  const handleOpenChange = (newOpen: boolean) => {
    // Autoriser le changement si : OUverture demandée OU pas de suppression en cours
    if (newOpen || !isDeleting) {
      onOpenChange(newOpen)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            Supprimer l'événement
          </AlertDialogTitle>
          <AlertDialogDescription>
            {event ? (
              <>Êtes-vous sûr de vouloir supprimer l'événement <strong>{event.name}</strong> ?</>
            ) : (
              <>Êtes-vous sûr de vouloir supprimer cet événement ?</>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="py-4 space-y-3">
          <p className="text-sm text-muted-foreground">
            Cette action est <strong>irréversible</strong>.
          </p>
          {/* Information attendue à l'ouverture, pas une erreur : annonce polie (R9). */}
          <Banner variant="destructive" role="status">
            <AlertTriangle aria-hidden="true" />
            <BannerTitle>Attention : Cette suppression va également supprimer :</BannerTitle>
            <BannerDescription>
              <ul className="list-disc list-inside space-y-0.5">
                <li>Tous les créneaux horaires associés</li>
                <li>Toutes les réservations confirmées</li>
                <li>Les utilisateurs autorisés</li>
                <li>Les invitations envoyées</li>
              </ul>
            </BannerDescription>
          </Banner>
          <p className="text-sm text-muted-foreground">
            Les membres inscrits à un créneau à venir seront prévenus par e-mail.
          </p>
          <HoursImpactWarning {...hoursImpact} />
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>Fermer</AlertDialogCancel>
          <Button
            type="button"
            variant="outline-destructive"
            onClick={handleConfirm}
            disabled={isDeleting || hoursImpact.isChecking}
          >
            {isDeleting ? 'Suppression...' : 'Supprimer'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
