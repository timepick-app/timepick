import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { EventForm } from './EventForm'
import type { EventFormRef } from './EventForm'
import { useCreateEvent } from '@/hooks/useEvents'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import type { ApiErrorEnvelope } from '@/types/apiError'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { OrgHoursNote } from '@/components/OrgHoursNote'

interface CreateEventSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * CreateEventSheet
 *
 * Sheet de création d'événement : formulaire Détails seul + bouton Créer.
 * Au clic Créer : POST /admin/events → redirection vers la vue d'édition + toast succès.
 * Erreur 409 (nom déjà pris) : affichée sur le champ Nom via nameError.
 * Autre erreur : toast.error.
 */
export function CreateEventSheet({ open, onOpenChange }: CreateEventSheetProps) {
  const isMobile = useMediaQuery('(max-width: 768px)')
  const navigate = useNavigate()
  const formRef = useRef<EventFormRef>(null)
  const [nameError, setNameError] = useState<string | null>(null)
  const { createEvent, isCreating } = useCreateEvent()

  async function handleCreate() {
    const data = formRef.current?.submit()
    if (!data) return

    let created: Awaited<ReturnType<typeof createEvent>>
    try {
      created = await createEvent({
        name: data.name,
        description: data.description,
        // Instant ISO produit par EventForm (`orgInstantOf`, fuseau de l'organisation).
        opensAt: data.opensAt,
        hourTypeId: data.hourTypeId,
      })
    } catch (err) {
      const error = err as ApiErrorEnvelope
      if (error.response?.status === 409) {
        setNameError('Un événement porte déjà ce nom')
      } else {
        toast.error(
          userFacingErrorMessage(
            error,
            "La création de l'événement a échoué. Vos informations sont toujours dans le formulaire, réessayez."
          )
        )
      }
      return
    }

    onOpenChange(false)
    navigate(`/admin/events/${created.id}/edit`)
    toast.success('Événement créé — ajoutez vos créneaux et invités')
  }

  useEffect(() => {
    if (open) setNameError(null)
  }, [open])

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isMobile ? 'bottom' : 'right'}
        // Hauteur du contenu sur téléphone ; défile quand l'écran est trop court.
        className={`flex flex-col gap-6 overflow-y-auto ${isMobile ? 'max-h-[92dvh] rounded-t-lg' : ''}`}
      >
        <SheetHeader>
          {/* Mention FR86 dans l'en-tête du panneau, comme le panneau de créneau ;
              le champ date d'ouverture d'EventForm la référence par son id. */}
          <div className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 pr-8">
            <SheetTitle>Nouvel événement</SheetTitle>
            <OrgHoursNote id="opensAt-hours-note" />
          </div>
        </SheetHeader>
        <EventForm
          ref={formRef}
          nameError={nameError}
          onClearNameError={() => setNameError(null)}
          isSubmitting={isCreating}
        />
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end sm:space-x-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isCreating}>
            Annuler
          </Button>
          <Button onClick={handleCreate} disabled={isCreating}>
            Créer
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
