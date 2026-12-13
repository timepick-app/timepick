import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AxiosError } from 'axios'
import { toast } from 'sonner'
import { ERROR_CODES, type MyHoursEntryItem } from '@timepick/shared'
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useDeleteHourEntry, useMyHourEntrySource, useMyHourTypes } from '@/hooks/useMyHours'
import { hourEntryRemovalText } from '@/lib/hourTypes'
import { orgDayTimeOf } from '@/lib/orgTime'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { HourEntryForm, type HourEntryPrefill } from './HourEntryForm'

interface HourEntryFormApi {
  /** Ouvre « Déclarer des heures », prérempli par le point d'entrée (P3). */
  open: (prefill?: HourEntryPrefill) => void
  /** Ouvre « Modifier la déclaration » sur une heure déclarée. */
  openEdit: (item: MyHoursEntryItem) => void
  /**
   * « Dupliquer pour une autre date » (spécification § 7.4) : formulaire de
   * création avec type, horaires, événement et commentaire repris, date vide
   * et focus sur elle (D8). Rien n'est écrit avant « Enregistrer ».
   */
  openDuplicate: (item: MyHoursEntryItem) => void
  /** Demande confirmation avant de supprimer une heure déclarée. */
  requestDelete: (item: MyHoursEntryItem) => void
}

type FormRequest = { key: number; sheet: boolean } & (
  | { mode: 'create'; prefill: HourEntryPrefill }
  | { mode: 'edit'; item: MyHoursEntryItem }
)

const HourEntryFormContext = createContext<HourEntryFormApi | null>(null)

const DESCRIPTION = 'Ces heures comptent dès leur enregistrement.'
const DELETE_FAILED = 'La suppression a échoué. La déclaration est toujours dans vos heures, réessayez.'
/** Premier champ du formulaire (jamais le menu « Autres actions » ni la croix). */
const FIRST_FIELD = 'form :is(button, input, textarea)[id^="hour-entry-"]'
/** Champ Date : premier focus d'une copie, dont la date reste à choisir. */
const DAY_FIELD = '#hour-entry-day'

const duplicatePrefill = (item: MyHoursEntryItem): HourEntryPrefill => ({
  eventId: item.eventId ?? undefined,
  hourTypeId: item.hourTypeId,
  start: orgDayTimeOf(item.startTime).time,
  end: orgDayTimeOf(item.endTime).time,
  comment: item.comment ?? undefined,
  duplicate: true,
})

/**
 * Élément qui reçoit le focus après une suppression, la ligne d'origine
 * disparaissant : le « ⋯ » de la ligne suivante de la liste, sinon
 * « Déclarer des heures ».
 */
function focusAfterDelete(origin: HTMLElement | null): HTMLElement | null {
  const triggers = [...document.querySelectorAll<HTMLElement>('[data-hour-entry-actions]')]
  const index = origin ? triggers.indexOf(origin) : -1
  return (index === -1 ? undefined : triggers[index + 1]) ?? document.querySelector<HTMLElement>('[data-hour-entry-declare]')
}


/**
 * Hôte unique du formulaire de déclaration dans l'espace membre, monté par
 * `MemberLayout` : en-têtes de Mon agenda et de Mes heures, état vide,
 * calendrier et liste de Mes heures, page d'un événement l'ouvrent par
 * `useHourEntryForm()`. `Dialog` à partir de `md`, `Sheet` bas en dessous
 * (spécification § 7.3). Focus sur le premier champ à l'ouverture, rendu à
 * l'élément qui l'avait à la fermeture.
 *
 * Suppression (§ 7.3) : confirmation dans un `Dialog` voisin. Demandée depuis
 * le formulaire, elle ne s'ouvre qu'une fois le formulaire fermé et démonté
 * (`onCloseAutoFocus`) : jamais deux dialogues à l'écran, même pendant
 * l'animation de sortie. « Dupliquer pour une autre date » depuis le
 * formulaire remplace son contenu dans le même conteneur.
 *
 * Types d'heures, événements et dernière déclaration sont chargés dès le montage : les
 * valeurs par défaut sont prêtes au premier clic.
 */
export function HourEntryFormProvider({ children }: { children: ReactNode }) {
  const isMobile = useMediaQuery('(max-width: 767.98px)')
  const isMobileRef = useRef(isMobile)
  useEffect(() => {
    isMobileRef.current = isMobile
  }, [isMobile])
  const { data: types = [] } = useMyHourTypes()
  const source = useMyHourEntrySource()
  const remove = useDeleteHourEntry()
  // Chaque ouverture remonte un formulaire neuf (`key`) : aucune saisie ne survit à une fermeture.
  // Conteneur choisi à l'ouverture : une rotation qui franchit `md` ne remonte pas
  // le formulaire (la saisie serait perdue).
  const [request, setRequest] = useState<FormRequest | null>(null)
  const [deleting, setDeleting] = useState<MyHoursEntryItem | null>(null)
  const formOpen = useRef(false)
  // Suppression demandée depuis le formulaire : confirmée après sa fermeture.
  const pendingDelete = useRef<MyHoursEntryItem | null>(null)
  // Formulaire remplacé dans un conteneur déjà ouvert : focus sur son premier champ.
  const swapped = useRef(false)
  // Champ qui reçoit le focus à l'ouverture : le premier, ou la date d'une copie.
  const focusTarget = useRef(FIRST_FIELD)
  const contentRef = useRef<HTMLDivElement>(null)
  // Élément qui avait le focus à l'ouverture : il le retrouve à la fermeture
  // (spécification § 9). Ouvert par programme, le formulaire n'a pas de
  // `DialogTrigger` vers lequel Radix pourrait le rendre.
  const returnFocusRef = useRef<HTMLElement | null>(null)

  const close = useCallback(() => {
    formOpen.current = false
    setRequest(null)
  }, [])

  const api = useMemo<HourEntryFormApi>(() => {
    const show = (next: { mode: 'create'; prefill: HourEntryPrefill } | { mode: 'edit'; item: MyHoursEntryItem }) => {
      focusTarget.current = next.mode === 'create' && next.prefill.duplicate ? DAY_FIELD : FIRST_FIELD
      if (formOpen.current) swapped.current = true
      else returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      formOpen.current = true
      setRequest((current) => ({ ...next, key: (current?.key ?? 0) + 1, sheet: current?.sheet ?? isMobileRef.current }))
    }
    return {
      open: (prefill = {}) => show({ mode: 'create', prefill }),
      openEdit: (item) => show({ mode: 'edit', item }),
      openDuplicate: (item) => show({ mode: 'create', prefill: duplicatePrefill(item) }),
      requestDelete: (item) => {
        if (formOpen.current) {
          pendingDelete.current = item
          formOpen.current = false
          setRequest(null)
          return
        }
        returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        setDeleting(item)
      },
    }
  }, [setDeleting])

  useEffect(() => {
    if (!swapped.current) return
    swapped.current = false
    contentRef.current?.querySelector<HTMLElement>(focusTarget.current)?.focus()
  }, [request?.key])

  const restoreFocus = (event: Event) => {
    if (!returnFocusRef.current?.isConnected) return
    event.preventDefault()
    returnFocusRef.current.focus()
  }

  const afterFormClose = (event: Event) => {
    const item = pendingDelete.current
    if (!item) return restoreFocus(event)
    // Le formulaire est démonté : la confirmation s'ouvre seule à l'écran.
    pendingDelete.current = null
    event.preventDefault()
    setDeleting(item)
  }

  // Focus à l'ouverture sur le premier champ (spécification § 9), pas sur la croix de fermeture.
  const focusFirstField = (event: Event) => {
    event.preventDefault()
    ;(event.currentTarget as HTMLElement).querySelector<HTMLElement>(focusTarget.current)?.focus()
  }

  const confirmDelete = () => {
    if (!deleting) return
    remove.mutate(deleting.id, {
      onSuccess: () => {
        toast.success('Déclaration supprimée.')
        // Le « ⋯ » d'origine disparaît avec sa ligne : le focus ne tombe jamais sur <body>.
        returnFocusRef.current = focusAfterDelete(returnFocusRef.current)
        setDeleting(null)
      },
      onError: (err) => {
        const gone = (err as AxiosError<{ code?: string }>).response?.data?.code === ERROR_CODES.HOUR_ENTRY_NOT_FOUND
        toast.error(userFacingErrorMessage(err, DELETE_FAILED))
        if (gone) {
          returnFocusRef.current = focusAfterDelete(returnFocusRef.current)
          setDeleting(null)
        }
      },
    })
  }

  const title = request?.mode === 'edit' ? 'Modifier la déclaration' : 'Déclarer des heures'
  const form = request && (
    <HourEntryForm
      key={request.key}
      container={request.sheet ? 'sheet' : 'dialog'}
      source={source}
      prefill={request.mode === 'create' ? request.prefill : {}}
      editing={request.mode === 'edit' ? request.item : undefined}
      onClose={close}
      onDelete={api.requestDelete}
      onDuplicate={api.openDuplicate}
    />
  )

  return (
    <HourEntryFormContext.Provider value={api}>
      {children}
      {(request?.sheet ?? isMobile) ? (
        <Sheet open={request !== null} onOpenChange={(open) => !open && close()}>
          <SheetContent ref={contentRef} side="bottom" onOpenAutoFocus={focusFirstField} onCloseAutoFocus={afterFormClose} className="flex max-h-[92dvh] flex-col gap-6 overflow-y-auto rounded-t-lg">
            <SheetHeader>
              <SheetTitle>{title}</SheetTitle>
              <SheetDescription>{DESCRIPTION}</SheetDescription>
            </SheetHeader>
            {form}
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog open={request !== null} onOpenChange={(open) => !open && close()}>
          <DialogContent ref={contentRef} onOpenAutoFocus={focusFirstField} onCloseAutoFocus={afterFormClose} className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>{DESCRIPTION}</DialogDescription>
            </DialogHeader>
            {form}
          </DialogContent>
        </Dialog>
      )}

      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && !remove.isPending && setDeleting(null)}>
        <AlertDialogContent onCloseAutoFocus={restoreFocus} className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer cette déclaration ?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && hourEntryRemovalText(deleting, types, null)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="max-sm:[&>button]:flex-1">
            <AlertDialogCancel disabled={remove.isPending}>Annuler</AlertDialogCancel>
            <Button variant="outline-destructive" onClick={confirmDelete} disabled={remove.isPending}>
              {remove.isPending ? 'Suppression…' : 'Supprimer'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </HourEntryFormContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components -- hook d'accès au contexte, co-localisé avec HourEntryFormProvider (même motif que useAuth) ; confort HMR uniquement.
export function useHourEntryForm(): HourEntryFormApi {
  const api = useContext(HourEntryFormContext)
  if (!api) throw new Error('[useHourEntryForm] HourEntryFormProvider manquant')
  return api
}
