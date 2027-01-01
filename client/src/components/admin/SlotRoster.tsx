import { useRef, useState } from 'react'
import { Info, Users } from 'lucide-react'
import { formatOrgInstant } from '@/lib/orgTime'
import { fr } from 'date-fns/locale'
import type { AdminRosterEntry } from '@timepick/shared'
import type { SlotIdentity } from '@/components/SlotReminder'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { getInitials } from '@/lib/getInitials'
import { cn } from '@/lib/utils'
import { isUnanswered } from '@/lib/apiErrorCode'
import { useBookMember } from '@/hooks/useAdminBookings'
import { useFocusReturn } from '@/hooks/useFocusReturn'
import { SlotBookMember } from './SlotBookMember'
import { SlotRemoveBookingDialog } from './SlotRemoveBookingDialog'

/** Inscription et retrait par l'administrateur. */
export interface RosterManagement {
  eventId: string
  /** Créneau enregistré, rappelé dans la confirmation de retrait. */
  slot: SlotIdentity & { id: string }
  /** Raison pour laquelle personne ne peut être inscrit ni retiré ; `null` = possible. */
  blockedReason: string | null
  /** Créneau terminé : on inscrit encore, on ne retire plus (l'absence se marque). */
  ended: boolean
}

interface SlotRosterProps {
  /** Inscrits du créneau avec leur présence (`slot.roster`, admin). `null` = non chargé / aucun. */
  roster: AdminRosterEntry[] | null | undefined
  /** Décompte autoritaire des réservations (source de vérité du ratio). */
  currentBookings: number
  /** Capacité enregistrée, pas celle en cours de saisie. */
  capacity: number
  management: RosterManagement
  /**
   * Marque absent (`absent = true`) ou rétablit la présence d'un inscrit.
   * Proposé seulement pour une réservation comptable (`isAccountable`).
   */
  onSetAttendance: (entry: AdminRosterEntry, absent: boolean) => void
  /**
   * Réservation dont la présence est en cours d'enregistrement : sa ligne
   * l'annonce, et toutes les actions de présence restent désactivées jusqu'à la
   * réponse (une seule requête en vol, rien ne se réactive en cours de route).
   */
  pendingBookingId?: string | null
}

/**
 * Initiales (2 lettres) à partir d'un nom complet concaténé « Prénom Nom ».
 *
 * `name` est déjà concaténé côté SQL, alors que `getInitials` attend prénom et
 * nom séparés. On le re-découpe (1er segment = prénom, reste = nom) pour
 * réutiliser l'unique convention d'initiales du projet plutôt que d'en
 * introduire une seconde.
 */
function rosterInitials(name: string): string {
  const [first = '', ...rest] = name.trim().split(/\s+/)
  return getInitials(first, rest.join(' '))
}

/**
 * Dernière action de présence, « Marqué absent le 11 janv. 2026 à 09:00 par
 * Bruno Martin ». `null` si personne n'a touché à la présence. Un auteur dont
 * le compte a été supprimé n'est plus connu : la date reste, l'auteur devient
 * « un compte supprimé » — à ne pas confondre avec un auteur présent au nom vide.
 */
function attendanceChangeLabel(entry: AdminRosterEntry): string | null {
  if (!entry.attendanceChangedAt) return null
  if (Number.isNaN(new Date(entry.attendanceChangedAt).getTime())) return null
  const action = entry.isAbsent ? 'Marqué absent' : 'Présence rétablie'
  const author = entry.attendanceChangedBy
    ? entry.attendanceChangedBy.name.trim() || 'un compte sans nom'
    : 'un compte supprimé'
  return `${action} le ${formatOrgInstant(entry.attendanceChangedAt, "d MMM yyyy 'à' HH:mm", { locale: fr })} par ${author}`
}

/** « Inscription par Paul Recette », ou `null` si le membre s'est inscrit lui-même (ou origine inconnue). */
function bookedByLabel(entry: AdminRosterEntry): string | null {
  if (!entry.adminBookedAt) return null
  return `Inscription par ${entry.adminBookedBy ? entry.adminBookedBy.name.trim() || 'un compte sans nom' : 'un compte supprimé'}`
}

/**
 * Icône d'information (motif info-tooltip du Design System) portant la dernière action de présence en infobulle.
 * Survol et focus l'ouvrent (Radix) ; un clic ou un toucher l'ouvre aussi,
 * faute de survol sur un écran tactile. Pas de bascule au clic : au premier
 * toucher, le focus ouvre déjà l'infobulle et un clic qui basculerait la
 * refermerait aussitôt (constaté). Elle se ferme en touchant ailleurs, par
 * Échap ou en quittant le survol. Le nom accessible du bouton est la phrase
 * elle-même : un lecteur d'écran la lit sans ouvrir l'infobulle. Cible de
 * 24 × 24 px (WCAG 2.5.8). Doit être rendu sous un `TooltipProvider`.
 */
function AttendanceChangeHint({ label }: { label: string }) {
  const [open, setOpen] = useState(false)
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        asChild
        onClick={(event) => {
          // Sans preventDefault, Radix referme l'infobulle au clic.
          event.preventDefault()
          setOpen(true)
        }}
      >
        <button
          type="button"
          aria-label={label}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
        >
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * Inscrits d'un créneau (admin / organisateur), avec leur présence.
 *
 * Bloc volontairement différencié du formulaire (`bg-muted/40 rounded-lg border`)
 * pour signaler « contexte, pas champ éditable » — pattern liste dense type
 * shadcn-admin (avatar `h-8 w-8` + nom, séparateurs fins). Rendu dans le corps
 * scrollable du `SheetShell`, jamais hors scroll : une longue liste défile sans
 * pousser le footer.
 *
 * Actions de présence : une par inscrit, action secondaire répétée (`sm`),
 * affichée seulement quand le serveur déclare la réservation comptable
 * (créneau terminé, non annulé, événement publié). Le bloc vit dans le
 * `<form>` du créneau : les boutons sont `type="button"`, jamais une soumission.
 */
export function SlotRoster({ roster, currentBookings, capacity, management, onSetAttendance, pendingBookingId }: SlotRosterProps) {
  const list = roster ?? []
  const { eventId, slot, blockedReason, ended } = management
  const [removing, setRemoving] = useState<{ bookingId: string; name: string } | null>(null)
  // Résultat affiché dans le bloc : un toast recouvrirait les boutons du panneau.
  const [done, setDone] = useState<string | null>(null)
  // Tenue ici et non dans `SlotBookMember` : un retrait efface le refus précédent (« complet »), devenu faux.
  const booking = useBookMember(eventId, slot.id)
  // Réponse perdue mais membre présent dans la liste relue : l'inscription a bien eu lieu.
  const landed = isUnanswered(booking.error) ? list.find((entry) => entry.userId === booking.variables?.userId) : undefined
  const result = done ?? (landed ? `Inscription enregistrée pour ${landed.name}.` : null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const focusReturn = useFocusReturn(removing !== null, () => titleRef.current)
  const isFull = currentBookings >= capacity
  const isOver = currentBookings > capacity
  // Décompte autoritaire = currentBookings ; les noms viennent du roster.
  // En cas de divergence (agrégat non hydraté / désync), on le signale plutôt
  // que d'affirmer « aucun inscrit » sous un ratio non nul.
  const hiddenCount = currentBookings - list.length
  const ratioLabel = `${currentBookings} sur ${capacity} place${capacity > 1 ? 's' : ''}${
    isOver ? ', surcapacité' : isFull ? ', complet' : ''
  }`

  return (
    <section
      aria-labelledby="slot-roster-title"
      className="rounded-lg border bg-muted/40 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3
          id="slot-roster-title"
          ref={titleRef}
          // Repère du focus quand le bouton utilisé a disparu ou se désactive.
          tabIndex={-1}
          className="-mx-1 flex items-center gap-2 rounded-sm px-1 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          <Users className="h-4 w-4 text-muted-foreground" aria-hidden />
          Inscrits
        </h3>
        <Badge
          // Complet = objectif atteint, pas une alerte : seul le dépassement en est une.
          variant={isOver ? 'destructive' : 'default'}
          role="img"
          aria-label={ratioLabel}
        >
          {currentBookings} / {capacity}
        </Badge>
      </div>

      <div className="mt-3 border-b border-border/60 pb-3">
        {blockedReason ? (
          <p className="text-xs text-muted-foreground">{blockedReason}</p>
        ) : (
          <SlotBookMember
            eventId={eventId}
            booking={booking}
            landed={landed !== undefined}
            roster={list}
            isFull={isFull}
            ended={ended}
            onBooked={(name) => {
              setDone(`Inscription enregistrée pour ${name}.`)
              titleRef.current?.focus()
            }}
            onFocusLost={() => titleRef.current?.focus()}
            onChoose={() => setDone(null)}
          />
        )}
        {result && (
          <Banner variant="success" density="compact" role="status" className="mt-2">
            <BannerDescription className="[overflow-wrap:anywhere]">{result}</BannerDescription>
          </Banner>
        )}
      </div>

      {list.length === 0 ? (
        currentBookings > 0 ? (
          <p className="py-4 text-center text-sm text-amber-600">
            {currentBookings} inscrit(s) — détail indisponible.
          </p>
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Aucun inscrit pour l'instant.
          </p>
        )
      ) : (
        <>
          <ul className="mt-2 max-h-64 divide-y divide-border/60 overflow-y-auto">
            {list.map((entry) => {
              const named = entry.name?.trim()
              const displayName = named || 'Sans nom renseigné'
              const changeLabel = attendanceChangeLabel(entry)
              const bookedBy = bookedByLabel(entry)
              const actionLabel = entry.isAbsent ? 'Rétablir la présence' : 'Marquer absent'
              const isPending = pendingBookingId === entry.bookingId
              return (
                <li key={entry.bookingId} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
                  <Avatar className="h-8 w-8">
                    <AvatarFallback className="text-xs font-medium">
                      {named ? rosterInitials(named) : '—'}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1 basis-40">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          'truncate text-sm',
                          named ? 'text-foreground' : 'italic text-muted-foreground'
                        )}
                      >
                        {displayName}
                      </span>
                      {entry.isAbsent && (
                        <Badge variant="error" appearance="soft" className="shrink-0">
                          Absent
                        </Badge>
                      )}
                      {changeLabel && <AttendanceChangeHint label={changeLabel} />}
                    </div>
                    {bookedBy && <p className="truncate text-xs text-muted-foreground">{bookedBy}</p>}
                  </div>
                  {entry.isAccountable && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="ml-auto shrink-0"
                      aria-label={`${isPending ? 'Enregistrement…' : actionLabel} : ${displayName}`}
                      disabled={pendingBookingId != null}
                      onClick={() => onSetAttendance(entry, !entry.isAbsent)}
                    >
                      {isPending ? 'Enregistrement…' : actionLabel}
                    </Button>
                  )}
                  {!blockedReason && !ended && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="ml-auto shrink-0"
                      aria-label={`Retirer : ${displayName}`}
                      onClick={() => {
                        focusReturn.remember(null)
                        setDone(null)
                        setRemoving({ bookingId: entry.bookingId, name: displayName })
                      }}
                    >
                      Retirer
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
          {hiddenCount > 0 && (
            <p className="mt-2 text-xs text-amber-600">
              Liste partielle : {list.length}/{currentBookings} nom(s) affiché(s).
            </p>
          )}
        </>
      )}
      {removing && (
        <SlotRemoveBookingDialog
          eventId={eventId}
          bookingId={removing.bookingId}
          name={removing.name}
          gone={roster != null && !roster.some((entry) => entry.bookingId === removing.bookingId)}
          slot={slot}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            booking.reset()
            setDone(`Inscription retirée pour ${removing.name}.`)
            focusReturn.remember(titleRef.current)
          }}
          onCloseAutoFocus={focusReturn.onCloseAutoFocus}
        />
      )}
    </section>
  )
}
