import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { toast } from 'sonner'
import {
  ERROR_CODES,
  type AdminHoursEntryItem,
  type Exercise,
  type HourEntryConflict,
  type HourEntryStatus,
} from '@timepick/shared'
import { OfflineValidationBanner } from '@/components/admin/OfflineValidationBanner'
import { HourEntryRejectionForm } from '@/components/admin/HourEntryRejectionForm'
import { HourEntryForm } from '@/components/hours/HourEntryForm'
import { HoursList } from '@/components/hours/HoursList'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { Banner, BannerDescription, BannerTitle } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Typography } from '@/components/ui/typography'
import { useFocusReturn, useRefocusWhenReady } from '@/hooks/useFocusReturn'
import { useDeleteMemberHourEntry, useMemberHourEntrySource, useMemberHoursDetail } from '@/hooks/useHours'
import { OTHER_VALIDATION_TEXT, useHourValidationSetting, useIsReviewingHours, useValidateHourEntries } from '@/hooks/useHourValidation'
import { useMyHourTypes } from '@/hooks/useMyHours'
import { useUsers } from '@/hooks/useUsers'
import { hourEntryRejectionText, hourEntryRemovalText, hourSpanText, validationFailureText } from '@/lib/hourTypes'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { hasErrorCode } from '@/lib/apiErrorCode'
import { ofName } from '@/lib/ofName'

/** Membre dont l'administrateur gère les heures. */
export interface HoursMember {
  id: string
  /** Prénom et nom, tels qu'affichés dans les titres et les phrases. */
  name: string
}

/** Décision ou modification non enregistrée : ce qui a échoué, puis pourquoi. */
interface Notice {
  title: string
  text: string
  /** L'heure existe toujours, dans un autre état que celui affiché. */
  changed?: boolean
  /** L'heure était déjà dans l'état demandé : une information, pas un échec. */
  already?: boolean
}

type View = { kind: 'list' } | { kind: 'form'; editing?: AdminHoursEntryItem } | { kind: 'delete' | 'reject'; item: AdminHoursEntryItem }

const SHEET_CLASS = 'flex w-full flex-col gap-6 sm:max-w-lg'
// Zone défilante élargie à droite dans le padding du panneau (p-6) : la barre de
// défilement, même superposée (macOS), y passe sans recouvrir le bord des champs ;
// `scrollbar-gutter` réserve sa place quand elle est classique (pas de saut à son apparition).
const BODY_CLASS = '-ml-1 -mr-4 min-h-0 flex-1 overflow-y-auto pl-1 pr-4 [scrollbar-gutter:stable]'
const DESCRIPTION = 'Ces heures comptent dès leur enregistrement.'
const EDIT_DESCRIPTION: Record<HourEntryStatus, string> = {
  validated: 'Cette déclaration est validée.',
  pending: 'Cette déclaration attend votre décision.',
  rejected: 'Cette déclaration est refusée.',
}
/** Premier champ du formulaire (jamais le bouton Retour ni la croix). */
const FIRST_FIELD = 'form :is(button, input, textarea)[id^="hour-entry-"]'

/**
 * Panneau d'un membre sur `/admin/heures` (FR99, spécification § 7.6) :
 * `Sheet` à droite, ses heures de l'exercice du plus récent au plus ancien,
 * Valider, Refuser, Modifier et Supprimer sur chaque heure déclarée, puis ses
 * heures en attente ou refusées hors de cet exercice. Ouvert aussi depuis la page Membres,
 * sans exercice : celui que le serveur résout. Le formulaire, le refus et la
 * confirmation de suppression REMPLACENT la liste dans le même panneau
 * (« Retour »), jamais un dialogue par-dessus. Avec `entry`, le panneau
 * s'ouvre sur le formulaire de cette heure, sans liste : revenir le ferme.
 */
export function MemberHoursSheet({
  member,
  exercise,
  entry,
  onEntryNotice,
  onClose,
  focusFallback,
}: {
  member: HoursMember | null
  /** Heure ouverte seule (vue « Déclarations »), de n'importe quel exercice. */
  entry?: AdminHoursEntryItem
  /** Avec `entry` : ce qui n'a pas été enregistré, à lire dans la page une fois le panneau fermé. */
  onEntryNotice?: (notice: Notice) => void
  exercise: Exercise | null
  onClose: () => void
  /** Repère du focus à la fermeture quand la ligne du membre a quitté le tableau (dernière heure supprimée). */
  focusFallback?: () => HTMLElement | null
}) {
  const { onCloseAutoFocus } = useFocusReturn(member !== null, focusFallback)
  // Confirmation de suppression affichée dans le panneau : il devient un `alertdialog`,
  // annoncé comme action destructive, sans dialogue posé par-dessus.
  const [confirming, setConfirming] = useState(false)
  const reviewing = useIsReviewingHours()
  return (
    <Sheet open={member !== null} onOpenChange={(open) => !open && !reviewing && onClose()}>
      <SheetContent
        side="right"
        role={confirming ? 'alertdialog' : 'dialog'}
        className={SHEET_CLASS}
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={
          entry &&
          ((event) => {
            event.preventDefault()
            ;(event.currentTarget as HTMLElement).querySelector<HTMLElement>(FIRST_FIELD)?.focus()
          })
        }
      >
        {member && (
          <MemberPanel
            key={entry?.id ?? member.id}
            member={member}
            exercise={exercise}
            entry={entry}
            onEntryNotice={onEntryNotice}
            onClose={onClose}
            onConfirmingChange={setConfirming}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}

function MemberPanel({
  member,
  exercise,
  entry,
  onEntryNotice,
  onClose,
  onConfirmingChange,
}: {
  member: HoursMember
  exercise: Exercise | null
  entry?: AdminHoursEntryItem
  onEntryNotice?: (notice: Notice) => void
  onClose: () => void
  onConfirmingChange: (confirming: boolean) => void
}) {
  const [view, setView] = useState<View>(entry ? { kind: 'form', editing: entry } : { kind: 'list' })
  const detail = useMemberHoursDetail(member.id, exercise?.id, !entry)
  const source = useMemberHourEntrySource(member)
  const { data: types = [] } = useMyHourTypes()
  const remove = useDeleteMemberHourEntry()
  const validate = useValidateHourEntries()
  const validatingId = validate.isPending ? validate.variables[0].id : null
  // Validation désactivée : plus de refus d'une heure validée, mais une heure refusée se valide toujours.
  const validationEnabled = useHourValidationSetting().data?.enabled !== false
  // Décision ou modification non enregistrée, à lire au-dessus de la liste relue.
  const [notice, setNotice] = useState<Notice | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const cancelDeleteRef = useRef<HTMLButtonElement>(null)
  // Élément de la liste qui a ouvert le formulaire ou la confirmation : il retrouve le focus au retour.
  const returnFocus = useRef<HTMLElement | null>(null)
  // Vue précédente : le focus ne bouge qu'à un vrai changement de vue (pas au montage, ni au double effet du StrictMode).
  const shownKind = useRef(view.kind)

  const show = (next: View) => {
    setNotice(null)
    if (view.kind === 'list' && document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement
    setView(next)
  }
  const back = () => {
    // Quitter le formulaire pendant la validation de son heure, suspendue hors ligne, y renonce ; celle d'une autre attend toujours.
    if (view.kind === 'form' && validatingId === view.editing?.id) validate.abandon()
    if (entry) onClose()
    else setView({ kind: 'list' })
  }
  const backWithNotice = (shown: Notice) => {
    if (entry) onEntryNotice?.(shown)
    else setNotice(shown)
    back()
  }
  /** Décision déjà prise ; seule, l'heure est nommée par la page qui a ouvert le panneau. */
  const alreadyNotice = (item: AdminHoursEntryItem, status: 'validée' | 'refusée'): Notice => ({
    title: `La déclaration ${ofName(member.name)} est déjà ${status}`,
    text: entry ? '' : `${hourSpanText(item)}.`,
    changed: true,
    already: true,
  })
  // Une heure validée peut quitter la liste (hors de l'exercice) avec le bouton qui avait le focus.
  const noArea = useRef<HTMLElement>(null)
  const requestRefocus = useRefocusWhenReady(!validate.isPending, noArea, () => addRef.current?.focus())
  /** Depuis le formulaire, rend l'heure en conflit : elle s'y corrige sur place. Toute autre raison l'a périmé. */
  const validateEntry = async (item: AdminHoursEntryItem): Promise<HourEntryConflict | null> => {
    if (validate.isPending) {
      if (validatingId !== item.id) toast.error(`La déclaration n'a pas été validée. ${OTHER_VALIDATION_TEXT}`)
      return null
    }
    const fromForm = view.kind === 'form'
    const elsewhere = detail.data?.unvalidatedElsewhere.some(({ id }) => id === item.id)
    setNotice(null)
    if (!fromForm) requestRefocus()
    let failure
    try {
      failure = (await validate.mutateAsync([{ id: item.id, revision: item.revision }])).failures[0]
    } catch (err) {
      const title = "La validation n'a pas été confirmée"
      const text = userFacingErrorMessage(err, 'Vérifiez la déclaration, puis réessayez.')
      if (fromForm) toast.error(`${title}. ${text}`)
      else setNotice({ title, text })
      return null
    }
    if (fromForm && failure?.conflict) return failure.conflict
    if (failure) {
      const shown: Notice =
        failure.code === ERROR_CODES.HOUR_ENTRY_ALREADY_REVIEWED
          ? alreadyNotice(item, 'validée')
          : {
              title: "La déclaration n'a pas été validée",
              text: validationFailureText(failure),
              changed: failure.code === ERROR_CODES.HOUR_ENTRY_CHANGED,
            }
      if (fromForm) backWithNotice(shown)
      else setNotice(shown)
      return null
    }
    const success = `Déclaration ${ofName(member.name)} validée.`
    if (elsewhere) {
      // Elle vient de quitter le panneau : dire où la revoir, pour revenir sur une erreur.
      toast.success(success, {
        description: "Elle est hors de l'exercice affiché : retrouvez-la dans Heures → Déclarations, statut « Validée ».",
        duration: 10_000,
      })
    } else toast.success(success)
    if (fromForm) back()
    return null
  }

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
    else if (view.kind === 'reject') panelRef.current?.querySelector<HTMLElement>('textarea')?.focus()
    else (returnFocus.current?.isConnected ? returnFocus.current : addRef.current)?.focus()
  }, [view])

  const confirmDelete = (item: AdminHoursEntryItem) => {
    remove.mutate({ id: item.id, revision: item.revision }, {
      onSuccess: () => {
        toast.success(`Déclaration ${ofName(member.name)} supprimée.`)
        // Sa ligne va disparaître : le focus va à « Ajouter des heures ».
        returnFocus.current = null
        back()
      },
      onError: (err) => {
        if (hasErrorCode(err, ERROR_CODES.HOUR_ENTRY_CHANGED)) {
          backWithNotice({ title: "La déclaration n'a pas été supprimée", text: userFacingErrorMessage(err, ''), changed: true })
          return
        }
        toast.error(
          userFacingErrorMessage(err, `La suppression a échoué. La déclaration est toujours dans les heures ${ofName(member.name)}, réessayez.`),
        )
        if (hasErrorCode(err, ERROR_CODES.HOUR_ENTRY_NOT_FOUND)) back()
      },
    })
  }

  // La liste reste montée (masquée) pendant le formulaire et la confirmation :
  // son bouton « ⋯ » retrouve le focus au retour (spécification § 9).
  const list = !entry && (
    <ListView
      member={member}
      exercise={exercise}
      detail={detail}
      notice={notice}
      onAbandonValidation={validate.isPaused ? validate.abandon : undefined}
      addRef={addRef}
      show={show}
      onValidate={validateEntry}
      rejectable={validationEnabled}
      hidden={view.kind !== 'list'}
    />
  )

  if (view.kind === 'form') {
    const { editing } = view
    const validating = editing !== undefined && validatingId === editing.id
    return (
      <>
        {list}
        <div ref={panelRef} className="contents">
          <SheetHeader>
            {!entry && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-ml-3 w-fit"
                onClick={back}
                // Le résultat de la validation ramène à la liste : il fermerait un autre formulaire ouvert entre-temps.
                disabled={validating && !validate.isPaused}
              >
                <ArrowLeft aria-hidden="true" />
                Retour
              </Button>
            )}
            <SheetTitle>{editing ? 'Modifier la déclaration' : 'Ajouter des heures'}</SheetTitle>
            <SheetDescription>
              Heures {ofName(member.name)}. {editing ? EDIT_DESCRIPTION[editing.status] : DESCRIPTION}
            </SheetDescription>
          </SheetHeader>
          <div className={BODY_CLASS}>
            <HourEntryForm
              container="sheet"
              prefill={{}}
              source={source}
              editing={editing}
              onClose={back}
              onDelete={(item) => show({ kind: 'delete', item })}
              onValidate={editing && editing.status !== 'validated' ? validateEntry : undefined}
              onReject={
                editing && editing.status !== 'rejected' && validationEnabled ? (item) => show({ kind: 'reject', item }) : undefined
              }
              validating={validating}
              otherValidating={validatingId !== null && !validating}
              validationPaused={validating && validate.isPaused}
              onStale={(text) => backWithNotice({ title: "La modification n'a pas été enregistrée", text, changed: true })}
            />
          </div>
        </div>
      </>
    )
  }

  if (view.kind === 'reject') {
    return (
      <>
        {list}
        <div ref={panelRef} className="contents">
          <SheetHeader>
            <SheetTitle>Refuser cette déclaration ?</SheetTitle>
            <SheetDescription>{hourEntryRejectionText(view.item, types, member.name)}</SheetDescription>
          </SheetHeader>
          <div className={BODY_CLASS}>
            <HourEntryRejectionForm
              container="sheet"
              entry={view.item}
              onCancel={back}
              onDone={() => {
                toast.success(`Déclaration ${ofName(member.name)} refusée.`)
                back()
              }}
              onStale={(text, { exists, already }) =>
                backWithNotice(already ? alreadyNotice(view.item, 'refusée') : { title: "La déclaration n'a pas été refusée", text, changed: exists })
              }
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
  notice,
  onAbandonValidation,
  addRef,
  show,
  onValidate,
  rejectable,
  hidden,
}: {
  member: HoursMember
  exercise: Exercise | null
  detail: ReturnType<typeof useMemberHoursDetail>
  notice: Notice | null
  /** Validation suspendue hors ligne : y renoncer. */
  onAbandonValidation?: () => void
  addRef: React.RefObject<HTMLButtonElement | null>
  show: (view: View) => void
  onValidate: (item: AdminHoursEntryItem) => void
  /** Refuser proposé (validation activée). */
  rejectable: boolean
  hidden: boolean
}) {
  const data = detail.data
  // Exercice que le serveur a résolu ; en attendant, celui de la page.
  const period = data ? (data.exercise?.name ?? 'Depuis le début') : (exercise?.name ?? 'Chargement…')
  const actions = {
    onValidate,
    onReject: rejectable ? (item: AdminHoursEntryItem) => show({ kind: 'reject', item }) : undefined,
    onEdit: (item: AdminHoursEntryItem) => show({ kind: 'form', editing: item }),
    onDelete: (item: AdminHoursEntryItem) => show({ kind: 'delete', item }),
  }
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
  } else {
    content = (
      <>
        {/* En tête : sous une longue liste, une heure à traiter passerait inaperçue. */}
        {data.unvalidatedElsewhere.length > 0 && (
          <section aria-labelledby="hours-unvalidated-elsewhere" className="mb-4 border-b pb-4">
            <Typography id="hours-unvalidated-elsewhere" as="h3" variant="body-sm" weight="medium" color="muted">
              À traiter hors de cet exercice
            </Typography>
            <HoursList hourTypes={data.hourTypes} items={data.unvalidatedElsewhere} audience="admin" {...actions} />
          </section>
        )}
        {data.items.length === 0 ? (
          <Typography variant="body" color="muted">
            Aucune heure sur cet exercice.
          </Typography>
        ) : (
          <HoursList hourTypes={data.hourTypes} items={data.items} audience="admin" {...actions} />
        )}
      </>
    )
  }

  return (
    <div hidden={hidden} className={hidden ? undefined : 'contents'}>
      {/* Un seul titre de dialogue à la fois : il nomme le panneau (Radix). */}
      {!hidden && (
        <SheetHeader className="text-left">
          {/* À gauche à toutes les largeurs : la ligne du titre est un flex aligné à gauche, le sous-titre la suit.
              Mention de fuseau à côté du titre, hors de lui : le nom du panneau reste « Heures de … ». */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pr-6">
            <SheetTitle>Heures {ofName(member.name)}</SheetTitle>
            <OrgHoursNote />
          </div>
          <SheetDescription>{period}</SheetDescription>
        </SheetHeader>
      )}
      {onAbandonValidation && !hidden && <OfflineValidationBanner onAbandon={onAbandonValidation} />}
      {notice && !hidden && (
        <Banner variant={notice.already ? 'info' : 'destructive'}>
          <BannerTitle>{notice.title}</BannerTitle>
          <BannerDescription>{notice.text}</BannerDescription>
        </Banner>
      )}
      <div className={BODY_CLASS}>{content}</div>
      <SheetFooter className="max-sm:[&>button]:flex-1">
        <Button ref={addRef} onClick={() => show({ kind: 'form' })}>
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
