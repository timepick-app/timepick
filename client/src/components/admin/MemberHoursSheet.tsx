import { useEffect, useMemo, useRef, useState } from 'react'
import type { AxiosError } from 'axios'
import { ArrowLeft } from 'lucide-react'
import { toast } from 'sonner'
import { ERROR_CODES, type AdminHoursEntryItem, type Exercise } from '@timepick/shared'
import { HourEntryForm } from '@/components/hours/HourEntryForm'
import { HoursList } from '@/components/hours/HoursList'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Typography } from '@/components/ui/typography'
import { useFocusReturn } from '@/hooks/useFocusReturn'
import { useDeleteMemberHourEntry, useMemberHourEntrySource, useMemberHoursDetail } from '@/hooks/useHours'
import { useMyHourTypes } from '@/hooks/useMyHours'
import { useUsers } from '@/hooks/useUsers'
import { hourEntryRemovalText } from '@/lib/hourTypes'
import { orgToday, type OrgDay } from '@/lib/orgTime'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'

/** Membre dont l'administrateur gère les heures. */
export interface HoursMember {
  id: string
  /** Prénom et nom, tels qu'affichés dans les titres et les phrases. */
  name: string
}

type View = { kind: 'list' } | { kind: 'form'; editing?: AdminHoursEntryItem } | { kind: 'delete'; item: AdminHoursEntryItem }

const SHEET_CLASS = 'flex w-full flex-col gap-6 sm:max-w-lg'
// Zone défilante élargie à droite dans le padding du panneau (p-6) : la barre de
// défilement, même superposée (macOS), y passe sans recouvrir le bord des champs ;
// `scrollbar-gutter` réserve sa place quand elle est classique (pas de saut à son apparition).
const BODY_CLASS = '-ml-1 -mr-4 min-h-0 flex-1 overflow-y-auto pl-1 pr-4 [scrollbar-gutter:stable]'
const DESCRIPTION = 'Ces heures comptent dès leur enregistrement.'
/** Premier champ du formulaire (jamais le bouton Retour ni la croix). */
const FIRST_FIELD = 'form :is(button, input, textarea)[id^="hour-entry-"]'

/**
 * Panneau d'un membre sur `/admin/heures` (FR99, spécification § 7.6) :
 * `Sheet` à droite, ses heures de l'exercice du plus récent au plus ancien,
 * Modifier et Supprimer sur chaque heure déclarée. Le formulaire et la
 * confirmation de suppression REMPLACENT la liste dans le même panneau
 * (« Retour »), jamais un dialogue par-dessus.
 */
export function MemberHoursSheet({
  member,
  exercise,
  onClose,
  focusFallback,
}: {
  member: HoursMember | null
  exercise: Exercise | null
  onClose: () => void
  /** Repère du focus à la fermeture quand la ligne du membre a quitté le tableau (dernière heure supprimée). */
  focusFallback?: () => HTMLElement | null
}) {
  const { onCloseAutoFocus } = useFocusReturn(member !== null, focusFallback)
  // Confirmation de suppression affichée dans le panneau : il devient un `alertdialog`,
  // annoncé comme action destructive, sans dialogue posé par-dessus.
  const [confirming, setConfirming] = useState(false)
  return (
    <Sheet open={member !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        role={confirming ? 'alertdialog' : 'dialog'}
        className={SHEET_CLASS}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {member && <MemberPanel key={member.id} member={member} exercise={exercise} onConfirmingChange={setConfirming} />}
      </SheetContent>
    </Sheet>
  )
}

function MemberPanel({
  member,
  exercise,
  onConfirmingChange,
}: {
  member: HoursMember
  exercise: Exercise | null
  onConfirmingChange: (confirming: boolean) => void
}) {
  const [view, setView] = useState<View>({ kind: 'list' })
  const detail = useMemberHoursDetail(member.id, exercise?.id)
  const source = useMemberHourEntrySource(member)
  const { data: types = [] } = useMyHourTypes()
  const remove = useDeleteMemberHourEntry()
  const panelRef = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const cancelDeleteRef = useRef<HTMLButtonElement>(null)
  // Élément de la liste qui a ouvert le formulaire ou la confirmation : il retrouve le focus au retour.
  const returnFocus = useRef<HTMLElement | null>(null)
  // Vue précédente : le focus ne bouge qu'à un vrai changement de vue (pas au montage, ni au double effet du StrictMode).
  const shownKind = useRef(view.kind)

  const show = (next: View) => {
    if (view.kind === 'list' && document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement
    setView(next)
  }
  const back = () => setView({ kind: 'list' })

  useEffect(() => {
    onConfirmingChange(view.kind === 'delete')
    return () => onConfirmingChange(false)
  }, [view.kind, onConfirmingChange])

  // Focus à chaque changement de vue (spécification § 9) ; à l'ouverture, Radix le place lui-même.
  useEffect(() => {
    if (shownKind.current === view.kind) return
    shownKind.current = view.kind
    if (view.kind === 'form') panelRef.current?.querySelector<HTMLElement>(FIRST_FIELD)?.focus()
    else if (view.kind === 'delete') cancelDeleteRef.current?.focus()
    else (returnFocus.current?.isConnected ? returnFocus.current : addRef.current)?.focus()
  }, [view])

  const confirmDelete = (item: AdminHoursEntryItem) => {
    remove.mutate(item.id, {
      onSuccess: () => {
        toast.success('Déclaration supprimée.')
        // Sa ligne va disparaître : le focus va à « Ajouter des heures ».
        returnFocus.current = null
        back()
      },
      onError: (err) => {
        toast.error(
          userFacingErrorMessage(err, `La suppression a échoué. La déclaration est toujours dans les heures de ${member.name}, réessayez.`),
        )
        if ((err as AxiosError<{ code?: string }>).response?.data?.code === ERROR_CODES.HOUR_ENTRY_NOT_FOUND) back()
      },
    })
  }

  // La liste reste montée (masquée) pendant le formulaire et la confirmation :
  // son bouton « ⋯ » retrouve le focus au retour (spécification § 9).
  const list = <ListView member={member} exercise={exercise} detail={detail} addRef={addRef} show={show} hidden={view.kind !== 'list'} />

  if (view.kind === 'form') {
    return (
      <>
        {list}
        <div ref={panelRef} className="contents">
          <SheetHeader>
            <Button type="button" variant="ghost" size="sm" className="-ml-3 w-fit" onClick={back}>
              <ArrowLeft aria-hidden="true" />
              Retour
            </Button>
            <SheetTitle>{view.editing ? 'Modifier la déclaration' : 'Ajouter des heures'}</SheetTitle>
            <SheetDescription>
              Heures de {member.name}. {DESCRIPTION}
            </SheetDescription>
          </SheetHeader>
          <div className={BODY_CLASS}>
            <HourEntryForm
              container="sheet"
              prefill={{}}
              source={source}
              editing={view.editing}
              onClose={back}
              onDelete={(item) => setView({ kind: 'delete', item })}
            />
          </div>
        </div>
      </>
    )
  }

  if (view.kind === 'delete') {
    return (
      <>
        {list}
        <SheetHeader>
          <SheetTitle>Supprimer cette déclaration ?</SheetTitle>
          <SheetDescription>{hourEntryRemovalText(view.item, types, member.name)}</SheetDescription>
        </SheetHeader>
        <SheetFooter className="max-sm:[&>button]:flex-1">
          <Button ref={cancelDeleteRef} variant="outline" onClick={back} disabled={remove.isPending}>
            Annuler
          </Button>
          <Button variant="outline-destructive" onClick={() => confirmDelete(view.item)} disabled={remove.isPending}>
            {remove.isPending ? 'Suppression…' : 'Supprimer'}
          </Button>
        </SheetFooter>
      </>
    )
  }

  return list
}

function ListView({
  member,
  exercise,
  detail,
  addRef,
  show,
  hidden,
}: {
  member: HoursMember
  exercise: Exercise | null
  detail: ReturnType<typeof useMemberHoursDetail>
  addRef: React.RefObject<HTMLButtonElement | null>
  show: (view: View) => void
  hidden: boolean
}) {
  const data = detail.data
  // Exercice futur : une heure ajoutée (fin passée) tomberait dans un autre exercice, hors de ce panneau.
  const notStarted = exercise !== null && (exercise.startsOn as OrgDay) > orgToday()
  let content: React.ReactNode
  if (detail.isPending) {
    content = (
      <Typography variant="body" color="muted">
        Chargement…
      </Typography>
    )
  } else if (detail.isError || !data) {
    content = (
      <Banner variant="destructive">
        <BannerDescription>
          {userFacingErrorMessage(detail.error, "Les heures de ce membre n'ont pas pu être chargées. Rien n'a été modifié : fermez le panneau et rouvrez-le.")}
        </BannerDescription>
      </Banner>
    )
  } else if (data.items.length === 0) {
    content = (
      <Typography variant="body" color="muted">
        {notStarted ? "Cet exercice n'a pas encore commencé : aucune heure n'y est comptée pour l'instant." : 'Aucune heure sur cet exercice.'}
      </Typography>
    )
  } else {
    content = (
      <HoursList
        hourTypes={data.hourTypes}
        items={data.items}
        audience="admin"
        onEdit={(item) => show({ kind: 'form', editing: item })}
        onDelete={(item) => show({ kind: 'delete', item })}
      />
    )
  }

  return (
    <div hidden={hidden} className={hidden ? undefined : 'contents'}>
      {/* Un seul titre de dialogue à la fois : il nomme le panneau (Radix). */}
      {!hidden && (
        <SheetHeader>
          {/* Mention de fuseau à côté du titre, hors de lui : le nom du panneau reste « Heures de … ». */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pr-6">
            <SheetTitle>Heures de {member.name}</SheetTitle>
            <OrgHoursNote />
          </div>
          <SheetDescription>{exercise ? exercise.name : 'Depuis le début'}</SheetDescription>
        </SheetHeader>
      )}
      <div className={BODY_CLASS}>{content}</div>
      {/* Motif du blocage : frère qui précède le pied (R11). */}
      {notStarted && (
        <p id="member-hours-add-reason" className="text-xs text-muted-foreground">
          Cet exercice n&apos;a pas encore commencé : on n&apos;y ajoute pas d&apos;heures faites.
        </p>
      )}
      <SheetFooter className="max-sm:[&>button]:flex-1">
        <Button
          ref={addRef}
          onClick={() => show({ kind: 'form' })}
          disabled={notStarted}
          aria-describedby={notStarted ? 'member-hours-add-reason' : undefined}
        >
          Ajouter des heures
        </Button>
      </SheetFooter>
    </div>
  )
}

/**
 * « Ajouter des heures » de l'en-tête de `/admin/heures` (FR100, § 7.6) :
 * `Sheet` à droite, premier champ « Membre » (liste déroulante avec
 * recherche) ; les champs suivants restent désactivés avec leur motif tant
 * qu'aucun membre n'est choisi, puis proposent les événements de ce membre.
 */
export function AddHoursSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { onCloseAutoFocus } = useFocusReturn(open)
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="right"
        className={SHEET_CLASS}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          ;(event.currentTarget as HTMLElement).querySelector<HTMLElement>(FIRST_FIELD)?.focus()
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader>
          <SheetTitle>Ajouter des heures</SheetTitle>
          <SheetDescription>{DESCRIPTION}</SheetDescription>
        </SheetHeader>
        {open && <AddHoursBody onClose={onClose} />}
      </SheetContent>
    </Sheet>
  )
}

function AddHoursBody({ onClose }: { onClose: () => void }) {
  const [member, setMember] = useState<HoursMember | null>(null)
  const source = useMemberHourEntrySource(member)
  const { users = [] } = useUsers({ limit: 1000 })
  const options = useMemo(
    () =>
      [...users]
        .sort(
          (a, b) =>
            (a.lastName ?? '').localeCompare(b.lastName ?? '', 'fr') || (a.firstName ?? '').localeCompare(b.firstName ?? '', 'fr'),
        )
        .map((user) => {
          const name = [user.firstName, user.lastName].filter(Boolean).join(' ')
          // L'e-mail distingue les homonymes (deux « Admin ») ; il est aussi cherché.
          return name ? { value: user.id, label: name, description: user.email } : { value: user.id, label: user.email }
        }),
    [users],
  )

  return (
    <div className={BODY_CLASS}>
      <HourEntryForm
        container="sheet"
        prefill={{}}
        source={source}
        memberPicker={{
          options,
          value: member?.id ?? null,
          onChange: (id) => setMember({ id, name: options.find((option) => option.value === id)?.label ?? '' }),
        }}
        onClose={onClose}
      />
    </div>
  )
}
