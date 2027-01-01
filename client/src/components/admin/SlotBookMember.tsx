import { useEffect, useMemo, useRef, useState } from 'react'
import type { AdminRosterEntry } from '@timepick/shared'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Combobox } from '@/components/ui/combobox'
import { Label } from '@/components/ui/label'
import type { BookMemberMutation } from '@/hooks/useAdminBookings'
import { useInvitationStatus } from '@/hooks/useInvitationStatus'
import { useUsers } from '@/hooks/useUsers'
import { formatFullName } from '@/lib/formatFullName'
import { isUnanswered } from '@/lib/apiErrorCode'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'

const INVITED = 'Invités'
const NOT_INVITED = 'Autres membres (non invités)'
const IMMEDIATE = "L'inscription est immédiate."
/** Un créneau terminé compte aussitôt dans les heures, et le retrait n'y est plus possible. */
const ENDED = "Créneau terminé : ses heures seront comptées. En cas d'erreur, vous pourrez seulement marquer une absence."

interface SlotBookMemberProps {
  eventId: string
  booking: BookMemberMutation
  /** Réponse perdue, mais inscription constatée dans la liste relue : l'échec n'est pas affiché. */
  landed: boolean
  roster: AdminRosterEntry[]
  /** Capacité ENREGISTRÉE atteinte : une capacité saisie mais non enregistrée ne libère pas de place. */
  isFull: boolean
  /** Créneau terminé : l'inscription compte aussitôt dans les heures. */
  ended: boolean
  /** Inscription enregistrée pour `name` : le bouton cliqué est désactivé, le focus est à rendre. */
  onBooked: (name: string) => void
  /** Refus après lequel le bouton reste désactivé (créneau devenu complet, membre déjà inscrit) : focus à rendre. */
  onFocusLost: () => void
  /** Nouveau choix : le résultat de l'action précédente n'a plus lieu d'être affiché. */
  onChoose: () => void
}

/**
 * Inscrit un membre à sa place, avec effet immédiat : le bouton « Enregistrer »
 * du créneau n'est pas concerné. Rendu dans le `<form>` du créneau, donc aucun
 * bouton de soumission ici.
 */
export function SlotBookMember({ eventId, booking, landed, roster, isFull, ended, onBooked, onFocusLost, onChoose }: SlotBookMemberProps) {
  const members = useUsers({ limit: 1000 })
  const invitees = useInvitationStatus(eventId)
  const { mutate: book, isPending, error, reset } = booking
  const [userId, setUserId] = useState('')
  const [notify, setNotify] = useState(true)
  const submitRef = useRef<HTMLButtonElement>(null)
  // Même remise à zéro que `onSuccess` : sinon, retiré ensuite, le membre réapparaîtrait déjà choisi.
  if (landed && userId) setUserId('')

  const loading = members.loading || invitees.isLoading
  const loadError = members.error || invitees.error

  const options = useMemo(() => {
    const invited = new Set(invitees.users.map((user) => user.id))
    const booked = new Set(roster.map((entry) => entry.userId))
    const all = members.users
      .filter((user) => !booked.has(user.id))
      .map((user) => ({
        value: user.id,
        label: formatFullName(user.firstName, user.lastName) || user.email,
        description: user.email,
        group: invited.has(user.id) ? INVITED : NOT_INVITED,
      }))
    return [...all.filter((o) => o.group === INVITED), ...all.filter((o) => o.group === NOT_INVITED)]
  }, [members.users, invitees.users, roster])
  const selected = options.find((option) => option.value === userId)
  const disabled = !selected || isFull || isPending

  // Désactivé pendant l'envoi, le bouton a perdu le focus. Rendu après l'affichage
  // du refus, une fois le bouton réactivé, sauf si l'utilisateur est déjà ailleurs.
  useEffect(() => {
    const button = submitRef.current
    if (!error || !button) return
    if (document.activeElement !== document.body && document.activeElement !== button) return
    if (disabled) onFocusLost()
    else button.focus()
    // `onFocusLost` change à chaque rendu : seuls le refus et l'état du bouton comptent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error, disabled])

  if (loadError) {
    return (
      <Banner variant="destructive" density="compact">
        <BannerDescription className="space-y-2">
          <p>La liste des membres n'a pas pu être chargée. Vérifiez votre connexion, puis réessayez.</p>
          <Button
            type="button"
            variant="outline-destructive"
            size="sm"
            onClick={() => {
              void members.refetch()
              void invitees.refetch()
            }}
          >
            Réessayer
          </Button>
        </BannerDescription>
      </Banner>
    )
  }

  const consequence = ended ? ENDED : IMMEDIATE
  const notInvited = "Ce membre n'est pas invité : il sera ajouté aux invités de l'événement, sans e-mail d'invitation."
  const hint = isFull
    ? "Créneau complet. Pour inscrire quelqu'un, augmentez la capacité, enregistrez, puis rouvrez ce créneau."
    : !selected
      ? `Choisissez un membre. ${consequence}`
      : selected.group === NOT_INVITED
        ? ended ? `${notInvited} ${ENDED}` : notInvited
        : consequence

  const submit = () => {
    if (!selected) return
    book(
      { userId: selected.value, notify },
      {
        onSuccess: () => {
          setUserId('')
          onBooked(selected.label)
        },
      },
    )
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="slot-book-member">Inscrire un membre</Label>
      <p id="slot-book-hint" className="text-xs text-muted-foreground">
        {hint}
      </p>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Combobox
            id="slot-book-member"
            options={options}
            value={userId}
            onChange={(value) => {
              setUserId(value)
              reset()
              onChoose()
            }}
            placeholder={loading ? 'Chargement…' : 'Choisir un membre'}
            searchLabel="Rechercher par nom ou e-mail"
            emptyText="Aucun membre à inscrire ne correspond."
            disabled={loading || isPending || isFull}
            aria-describedby="slot-book-hint"
          />
        </div>
        <Button
          ref={submitRef}
          type="button"
          variant="outline"
          onClick={submit}
          disabled={disabled}
          aria-describedby="slot-book-hint"
        >
          {isPending ? 'Inscription…' : 'Inscrire'}
        </Button>
      </div>
      {!isFull && (
        <div className="flex items-center gap-2">
          <Checkbox
            id="slot-book-notify"
            checked={notify}
            onCheckedChange={(value) => setNotify(value === true)}
            disabled={isPending}
          />
          <label htmlFor="slot-book-notify" className="cursor-pointer py-1 text-sm">
            Prévenir le membre par e-mail
          </label>
        </div>
      )}
      {error && !landed && (
        <Banner variant="destructive" density="compact">
          <BannerDescription>
            {isUnanswered(error)
              ? "Connexion interrompue : l'inscription n'est pas confirmée. Vérifiez la liste ci-dessous avant de réessayer."
              : userFacingErrorMessage(error, "L'inscription a échoué : personne n'a été inscrit. Réessayez.")}
          </BannerDescription>
        </Banner>
      )}
    </div>
  )
}
