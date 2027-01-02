import { useEffect, useRef, useState, type FormEvent } from 'react'
import { TriangleAlert } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { fr } from 'date-fns/locale'
import { toast } from 'sonner'
import {
  ERROR_CODES,
  HOUR_ENTRY_COMMENT_MAX,
  HOUR_ENTRY_MAX_MINUTES,
  type AdminHoursEntryItem,
  type HourEntryConflict,
  type MyHoursEntryItem,
} from '@timepick/shared'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { HourTypeField } from '@/components/hours/HourTypeField'
import { Banner, BannerDescription, BannerTitle } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Combobox, type ComboboxOption } from '@/components/ui/combobox'
import { DatePicker } from '@/components/ui/date-picker'
import { DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { SheetFooter } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { TimePicker } from '@/components/ui/time-picker'
import { Typography } from '@/components/ui/typography'
import { OFFLINE_VALIDATION_TEXT, OTHER_VALIDATION_TEXT } from '@/hooks/useHourValidation'
import { MY_HOUR_TYPES_KEY, invalidateAfterHourWrite, useMyHourTypes, type HourEntrySource } from '@/hooks/useMyHours'
import { formatMinutes } from '@/lib/formatMinutes'
import { hasSeveralHourTypes, hourEntryReviewText, hourEntryTrace, hourSpanText } from '@/lib/hourTypes'
import {
  addOrgDays,
  addOrgYears,
  formatOrgDay,
  orgHoursMention,
  orgDayNumber,
  orgDayTimeOf,
  orgInstantOf,
  type OrgInstantResult,
  orgSlotDays,
  orgToday,
  type OrgDay,
} from '@/lib/orgTime'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { apiErrorCode, apiErrorDetails } from '@/lib/apiErrorCode'
import { ofName } from '@/lib/ofName'
import type { MemberEvent } from '@/types/member'

/**
 * Valeurs reçues du point d'entrée (P3) : événement d'origine, jour cliqué,
 * plage glissée ; type et commentaire en plus pour une duplication.
 */
export interface HourEntryPrefill {
  eventId?: string
  hourTypeId?: string
  day?: OrgDay
  start?: string
  end?: string
  comment?: string
  /**
   * Copie d'une heure (« Dupliquer pour une autre date », D8) : date laissée
   * vide, à choisir — la même date chevaucherait l'original.
   */
  duplicate?: boolean
}

/** Heure déclarée modifiable : vue du membre (trace sans nom) ou de l'admin (auteur nommé). */
type EditableEntry = MyHoursEntryItem | AdminHoursEntryItem

interface HourEntryFormProps<E extends EditableEntry> {
  container: 'dialog' | 'sheet'
  prefill: HourEntryPrefill
  /** Membre concerné : ses événements, sa dernière déclaration, l'écriture (membre ou admin). */
  source: HourEntrySource<E>
  /**
   * Ajout depuis l'en-tête de `/admin/heures` (FR100) : premier champ
   * « Membre » ; les autres restent désactivés tant qu'aucun n'est choisi.
   */
  memberPicker?: { options: ComboboxOption[]; value: string | null; onChange: (memberId: string) => void }
  /** Heure déclarée modifiée ; absente : création. */
  editing?: E
  onClose: () => void
  /** Modification : « Supprimer » (pied, D3), confirmation par l'hôte. */
  onDelete?: (item: E) => void
  /**
   * Modification refusée parce que l'heure a changé depuis son affichage :
   * message à montrer à la place du formulaire, qui ne peut
   * plus être enregistré.
   */
  onStale?: (message: string) => void
  /** Conséquence d'un enregistrement, à lire avant de modifier : bloc jaune, et description de la fenêtre. */
  warning?: string
  /** Modification : « Dupliquer » (pied), inactif dès qu'un champ a changé. */
  onDuplicate?: (item: E) => void
  /**
   * Administrateur, heure en attente ou refusée : le bouton principal devient
   * « Valider ». Sans changement, il appelle cette fonction, qui rend l'heure
   * en conflit s'il y en a une ; sinon il enregistre, ce qui valide.
   */
  onValidate?: (item: E) => Promise<HourEntryConflict | null>
  /** Administrateur : « Refuser » (pied), inactif dès qu'un champ a changé. */
  onReject?: (item: E) => void
  /** Validation de CETTE heure en cours d'envoi chez l'hôte. */
  validating?: boolean
  /** Une autre heure est en cours de validation chez l'hôte, qui n'en envoie qu'une à la fois. */
  otherValidating?: boolean
  /** Décision suspendue hors ligne : dite au-dessus du pied, et « Annuler » y renonce. */
  validationPaused?: boolean
}

/** Valeur de l'option « Aucun événement » ; jamais un UUID. */
const NO_EVENT = 'none'
/** Annonce « moins de N caractères restants » au-delà de HOUR_ENTRY_COMMENT_MAX − COMMENT_WARN. */
const COMMENT_WARN = 50
/** Minutes d'une journée : arithmétique d'horloge (modulo), pas la borne de durée. */
const MINUTES_PER_DAY = 24 * 60
const ID = 'hour-entry'

const SAVE_FAILED = "L'enregistrement a échoué. Votre saisie est toujours à l'écran, réessayez."

/** `HH:mm` décalé de `minutes`, modulo 24 h. */
function addMinutesToTime(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number)
  const total = (((h * 60 + m + minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** « du 12 au 14 juin 2026 », « du 12 juin 2026 » (spécification § 7.3). */
function eventPeriod(event: MemberEvent): string | null {
  if (!event.startDate || !event.endDate) return null
  const { first, last } = orgSlotDays(event.startDate, event.endDate)
  const day = (d: OrgDay, pattern: string) => formatOrgDay(d, pattern, { locale: fr })
  if (first === last) return `du ${day(first, 'd MMMM yyyy')}`
  if (first.slice(0, 7) === last.slice(0, 7)) return `du ${orgDayNumber(first)} au ${day(last, 'd MMMM yyyy')}`
  if (first.slice(0, 4) === last.slice(0, 4)) return `du ${day(first, 'd MMMM')} au ${day(last, 'd MMMM yyyy')}`
  return `du ${day(first, 'd MMMM yyyy')} au ${day(last, 'd MMMM yyyy')}`
}

/**
 * Options du champ Événement : « Aucun événement » en tête, puis les
 * événements « En cours et à venir » (date croissante) et « Passés » (date
 * décroissante, sans créneau en dernier).
 */
function eventOptions(events: readonly MemberEvent[], kept: ComboboxOption | null): ComboboxOption[] {
  const byStart = (a: MemberEvent, b: MemberEvent) => (a.startDate ?? '').localeCompare(b.startDate ?? '')
  const upcoming = events.filter((e) => e.isUpcoming).sort(byStart)
  const past = events
    .filter((e) => !e.isUpcoming)
    .sort((a, b) => (a.startDate === null ? 1 : b.startDate === null ? -1 : byStart(b, a)))
  return [
    { value: NO_EVENT, label: 'Aucun événement' },
    ...(kept ? [kept] : []),
    ...upcoming.map((e) => ({ value: e.uuid, label: e.name, group: 'En cours et à venir' })),
    ...past.map((e) => ({ value: e.uuid, label: e.name, group: 'Passés' })),
  ]
}

/** Jour, heure murale et instant d'origine d'une borne d'heure modifiée. */
interface OriginBound {
  day: OrgDay
  time: string
  instant: string
}

const originOf = (instant: string): OriginBound => ({ ...orgDayTimeOf(instant), instant })

/**
 * Instant d'une borne saisie (AD-6 fuseau) : tant que jour et heure murale
 * sont ceux de l'instant d'origine, cet instant est renvoyé tel quel, sans
 * reconversion (une heure double ou un fuseau changé depuis ne déplacent
 * rien) ; sinon, conversion par `orgInstantOf`.
 */
function boundInstant(day: OrgDay, time: string, origin: OriginBound | null): OrgInstantResult {
  return origin && origin.day === day && origin.time === time ? { ok: true, instant: origin.instant } : orgInstantOf(day, time)
}

/**
 * Phrase du chevauchement (spécification § 7.3), en heure de l'organisation ;
 * `ownerName` : membre dont un administrateur saisit les heures.
 */
function overlapMessage(conflict: HourEntryConflict, ownerName: string | null): string {
  const event = conflict.eventName ? ` (${conflict.eventName})` : ''
  const pending = conflict.status === 'pending' ? ', en attente de validation' : ''
  return `Ces horaires chevauchent ${ownerName ? `les heures ${ofName(ownerName)}` : 'vos heures'} du ${hourSpanText(conflict)}${event}${pending}. Modifiez la date ou les horaires.`
}

/** Refus du serveur affichés sous un champ (R7). */
interface FieldErrors {
  event?: string
  day?: string
  times?: string
}

/**
 * Formulaire « Déclarer des heures » / « Modifier la déclaration » (FR92,
 * FR93, spécification § 7.3), rendu par `HourEntryFormProvider` dans un
 * `Dialog` ou un `Sheet` bas, et côté admin dans le panneau du membre
 * (`MemberHoursSheet`, § 7.6). Événements, dernière déclaration et écriture
 * viennent de `source` : ceux du membre connecté, ou ceux du membre dont
 * l'administrateur gère les heures.
 *
 * Valeurs dérivées plutôt qu'écrites (P3) : le type suit l'événement choisi,
 * puis la dernière déclaration, puis le type par défaut, tant que le membre
 * n'en a pas choisi un ; la fin vaut début + durée de la dernière déclaration
 * tant qu'elle n'est pas saisie. Une fin antérieure ou égale au début est le
 * lendemain ; la durée se calcule entre instants (`orgInstantOf`), jamais
 * entre heures murales : un jour de changement d'heure, 20:00 → 20:00 dure
 * 23 h ou 25 h.
 *
 * En modification, tous les champs reprennent l'heure ; une borne dont le jour
 * et l'heure murale n'ont pas changé renvoie son instant d'origine
 * (`boundInstant`). Un événement que la source ne propose plus (dépublié,
 * membre désinvité) reste choisi et envoyé tel quel : le serveur conserve un
 * rattachement inchangé (AD-6).
 */
export function HourEntryForm<E extends EditableEntry>({
  container,
  prefill,
  source,
  memberPicker,
  editing,
  onClose,
  onDelete,
  onStale,
  onDuplicate,
  onValidate,
  onReject,
  validating = false,
  otherValidating = false,
  validationPaused = false,
  warning,
}: HourEntryFormProps<E>) {
  const queryClient = useQueryClient()
  const { events, last } = source
  const { data: fetchedTypes = [] } = useMyHourTypes()
  const memberLocked = memberPicker !== undefined && memberPicker.value === null

  const today = orgToday()
  const [origin] = useState(() => (editing ? { start: originOf(editing.startTime), end: originOf(editing.endTime) } : null))
  const [eventChoice, setEventChoice] = useState(editing ? (editing.eventId ?? NO_EVENT) : (prefill.eventId ?? NO_EVENT))
  const [typeChoice, setTypeChoice] = useState<string | null>(editing?.hourTypeId ?? prefill.hourTypeId ?? null)
  const [day, setDay] = useState<OrgDay | null>(origin?.start.day ?? (prefill.duplicate ? null : (prefill.day ?? today)))
  const [start, setStart] = useState(origin?.start.time ?? prefill.start ?? '')
  const [endChoice, setEndChoice] = useState<string | null>(origin?.end.time ?? prefill.end ?? null)
  const [comment, setComment] = useState(editing?.comment ?? prefill.comment ?? '')
  const [errors, setErrors] = useState<FieldErrors>({})
  // Envoi de CE formulaire : un autre, fermé pendant le sien, ne le bloque pas.
  const [sending, setSending] = useState(false)
  // Types refusés par le serveur (supprimés entre-temps) : ils ne se remplacent jamais en
  // silence. Tous sont gardés : si la liste relue échoue, un ancien refus ne doit pas revenir.
  const [rejectedTypes, setRejectedTypes] = useState<ReadonlySet<string>>(() => new Set())
  const [lastRejected, setLastRejected] = useState<string | null>(null)
  // Horloge du motif « fin pas encore passée » : il se lève de lui-même quand la fin passe.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [])

  // Rattachement d'origine que la source ne propose plus : gardé comme option.
  const kept =
    editing?.eventId && !events.some((event) => event.uuid === editing.eventId)
      ? { value: editing.eventId, label: editing.eventName ?? '' }
      : null
  const options = eventOptions(events, kept)
  const selectedEvent = events.find((event) => event.uuid === eventChoice)
  const eventId = selectedEvent?.uuid ?? (kept && eventChoice === kept.value ? kept.value : null)
  // Un type refusé (404) est écarté tout de suite : la liste relue peut tarder, ou échouer.
  const types = rejectedTypes.size > 0 ? fetchedTypes.filter((type) => !rejectedTypes.has(type.id)) : fetchedTypes
  // Calculé sur la liste avant retrait : le champ reste visible pour porter le motif.
  const multiType = hasSeveralHourTypes(fetchedTypes)
  // Type choisi (ou refusé par le serveur) absent de la liste relue : supprimé dans un
  // autre onglet. Avec plusieurs types, la sélection est vidée et le membre choisit (X2).
  const wantedType = typeChoice ?? lastRejected
  const typeGone = multiType && wantedType !== null && !types.some((type) => type.id === wantedType)
  const typeId = typeGone
    ? undefined
    : [typeChoice, selectedEvent?.hourTypeId, last?.hourTypeId, types.find((t) => t.isDefault)?.id].find(
        (id) => id && types.some((type) => type.id === id),
      )
  const end = endChoice ?? (start && last ? addMinutesToTime(start, last.durationMinutes) : '')

  const startResult = day && start ? boundInstant(day, start, origin?.start ?? null) : null
  // Horaires d'origine intacts : le lendemain se lit sur l'heure enregistrée (une
  // heure créée par l'API peut finir le lendemain avec une heure murale > au début,
  // ou le même jour avec une heure murale < au début, les nuits de changement d'heure).
  const untouched = origin && day === origin.start.day && start === origin.start.time && end === origin.end.time
  const endsNextDay = untouched ? origin.end.day !== origin.start.day : Boolean(start && end && end <= start)
  const endResult = day && end ? boundInstant(endsNextDay ? addOrgDays(day, 1) : day, end, origin?.end ?? null) : null
  const startInstant = startResult?.ok ? startResult.instant : null
  const endInstant = endResult?.ok ? endResult.instant : null
  const duration =
    startInstant && endInstant ? Math.round((Date.parse(endInstant) - Date.parse(startInstant)) / 60_000) : null

  // Rien n'a changé : le serveur n'écrirait rien, et une heure en attente ou refusée le resterait.
  const unchanged =
    editing !== undefined &&
    untouched === true &&
    eventId === editing.eventId &&
    typeId === editing.hourTypeId &&
    (comment.trim() || null) === editing.comment

  // Mêmes caractères refusés que le serveur : tout caractère de contrôle sauf le saut de ligne.
  const commentInvalid = /[^\P{Cc}\n]/u.test(comment)
  const reason = memberLocked
    ? 'Choisissez un membre pour continuer.'
    : !day
    ? prefill.duplicate
      ? 'Choisissez la date de la copie.'
      : 'Choisissez une date.'
    : !start || !end
      ? 'Choisissez une heure de début et une heure de fin.'
      : startResult && !startResult.ok
        ? `${startResult.message}.`
        : endResult && !endResult.ok
          ? `${endResult.message}.`
          : typeGone
            ? "Choisissez un type d'heures."
          : duration !== null && duration > HOUR_ENTRY_MAX_MINUTES
            ? `Une déclaration dure au plus ${HOUR_ENTRY_MAX_MINUTES / 60}h.`
            : endInstant && Date.parse(endInstant) > now
              ? 'La fin doit être déjà passée : on déclare des heures faites.'
              : commentInvalid
                ? 'Le commentaire contient un caractère non autorisé (tabulation ou autre caractère invisible) : retirez-le.'
                : unchanged && !onValidate
                  ? 'Modifiez au moins un champ pour enregistrer.'
                  : unchanged && otherValidating
                    ? OTHER_VALIDATION_TEXT
                    : null

  // Dupliquer et refuser portent sur l'heure enregistrée : maintenant, la saisie serait perdue.
  const otherAction = onDuplicate ? 'dupliquer' : onReject ? 'refuser' : null
  const otherActionBlocked =
    editing && otherAction && !unchanged
      ? `${onValidate ? 'Validez' : 'Enregistrez'} ou annulez vos modifications pour ${otherAction}.`
      : null
  const busy = sending || validating
  // Ce qui part est la saisie du clic : la suite serait perdue à la fermeture.
  const locked = memberLocked || busy
  // Fermé pendant l'envoi, le formulaire ne ferme pas celui ouvert depuis.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => void (mounted.current = false)
  }, [])
  const close = () => {
    if (mounted.current) onClose()
  }
  // Champ à corriger après un refus : il ne reçoit le focus qu'une fois réactivé.
  const refocusType = useRef<string | null>(null)
  useEffect(() => {
    if (busy || !refocusType.current) return
    // Première radio ou liste déroulante, selon le nombre de types affichés.
    ;(document.getElementById(`${ID}-type-${refocusType.current}`) ?? document.getElementById(`${ID}-type`))?.focus()
    refocusType.current = null
  })

  const hoursNoteId = orgHoursMention() ? `${ID}-hours-note` : undefined
  const reasonId = `${ID}-reason`
  const liveId = `${ID}-live`
  const timesErrorId = `${ID}-times-error`
  const dayErrorId = `${ID}-day-error`
  const eventErrorId = `${ID}-event-error`
  const eventHelpId = `${ID}-event-help`
  const typeErrorId = `${ID}-type-error`
  const period = selectedEvent ? eventPeriod(selectedEvent) : null
  const memberHelpId = `${ID}-member-help`
  /** Champ désactivé faute de membre : son motif (sous « Membre ») le précède (R11). */
  const lockedBy = memberLocked ? memberHelpId : undefined
  const describedBy = (...ids: (string | false | null | undefined)[]) => ids.filter(Boolean).join(' ') || undefined
  const timesDescribedBy = describedBy(lockedBy, errors.times ? timesErrorId : duration !== null && liveId)
  const traces = editing ? [hourEntryTrace(editing), hourEntryReviewText(editing)].filter((line) => line !== null) : []

  const clear = (...fields: (keyof FieldErrors)[]) =>
    setErrors((current) => {
      const next = { ...current }
      for (const field of fields) delete next[field]
      return next
    })

  const fail = (err: unknown) => {
    const message = userFacingErrorMessage(err, SAVE_FAILED)
    switch (apiErrorCode(err)) {
      case ERROR_CODES.HOUR_ENTRY_OVERLAP: {
        const conflict = apiErrorDetails<HourEntryConflict>(err)
        setErrors({ times: conflict ? overlapMessage(conflict, source.ownerName) : message })
        return
      }
      case ERROR_CODES.HOUR_ENTRY_NOT_ENDED:
        setErrors({ times: message })
        return
      case ERROR_CODES.HOUR_ENTRY_TOO_OLD:
        setErrors({ day: message })
        return
      case ERROR_CODES.EVENT_NOT_ATTACHABLE:
        // L'événement refusé disparaît de la liste relue : le champ revient à
        // « Aucun événement » (le message dit pourquoi) et le type proposé reste figé.
        setEventChoice(NO_EVENT)
        setTypeChoice(typeId ?? null)
        setErrors({ event: message })
        void queryClient.invalidateQueries({ queryKey: source.eventsKey })
        return
      case ERROR_CODES.HOUR_ENTRY_NOT_FOUND:
        // Modification d'une heure supprimée entre-temps : rien à corriger ici,
        // la mutation de la source relit les heures.
        toast.error(message)
        close()
        return
      case ERROR_CODES.HOUR_ENTRY_CHANGED:
        if (!onStale || !mounted.current) break
        onStale(message)
        return
      case ERROR_CODES.HOUR_TYPE_NOT_FOUND: {
        void queryClient.invalidateQueries({ queryKey: MY_HOUR_TYPES_KEY })
        // Les heures du type supprimé ont changé de type : totaux et légendes derrière le formulaire aussi.
        invalidateAfterHourWrite(queryClient)
        // Plusieurs types restent : la liste relue retire le type, la sélection se vide
        // et le motif s'affiche sous le champ (un seul canal). Sinon, le seul type
        // restant s'impose : le message du serveur le dit.
        const remaining = types.filter((type) => type.id !== typeId)
        // Écarté dans tous les cas : sinon, relecture en échec, le même 404 revient à chaque envoi.
        if (typeId) setRejectedTypes((prev) => new Set(prev).add(typeId))
        if (hasSeveralHourTypes(remaining)) {
          setLastRejected(typeId ?? null)
          setTypeChoice(null)
          // « Enregistrer », qui avait le focus, se désactive : le focus va au champ à corriger.
          refocusType.current = remaining[0].id
          return
        }
      }
    }
    toast.error(message)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (editing && unchanged && onValidate && reason === null) {
      const conflict = await onValidate(editing)
      if (conflict) setErrors({ times: overlapMessage(conflict, source.ownerName) })
      return
    }
    if (reason !== null || !typeId || !startInstant || !endInstant || duration === null) return
    const input = { hourTypeId: typeId, eventId, startTime: startInstant, endTime: endInstant, comment: comment.trim() || null }
    let item
    // Reste vrai après un succès : rien ne repart pendant l'animation de fermeture.
    setSending(true)
    try {
      item = await source.save(input, editing)
    } catch (err) {
      setSending(false)
      fail(err)
      return
    }
    const subject = `Déclaration${source.ownerName ? ` ${ofName(source.ownerName)}` : ''}`
    const awaiting = item.status === 'pending' ? " Elle attend la validation d'un administrateur." : ''
    if (editing && onValidate) {
      toast.success(`${subject} modifiée et validée.`)
    } else if (editing) {
      toast.success(`${subject} modifiée.${awaiting}`)
    } else {
      const typeName = multiType ? types.find((type) => type.id === item.hourTypeId)?.name : undefined
      toast.success(`${subject} enregistrée : ${formatMinutes(item.durationMinutes)}${typeName ? `, ${typeName}` : ''}.${awaiting}`)
    }
    close()
  }

  const Footer = container === 'dialog' ? DialogFooter : SheetFooter

  return (
    <form onSubmit={submit} className={container === 'dialog' ? 'space-y-4' : 'space-y-6'} noValidate>
      {/* Traces de la dernière écriture (§ 7.3) et de la dernière décision. */}
      {traces.length > 0 && (
        <div className="space-y-1">
          {traces.map((line) => (
            <Typography key={line} variant="body-xs" color="muted">
              {line}
            </Typography>
          ))}
        </div>
      )}

      {warning && (
        <Banner variant="warning" role="status">
          <TriangleAlert aria-hidden="true" />
          <DialogDescription className="text-current">{warning}</DialogDescription>
        </Banner>
      )}

      {editing?.status === 'rejected' && (
        <Banner variant="destructive" role="status">
          <BannerTitle>Motif du refus</BannerTitle>
          <BannerDescription className="whitespace-pre-line [overflow-wrap:anywhere]">{editing.rejectionReason}</BannerDescription>
        </Banner>
      )}

      {memberPicker && (
        <div className="space-y-2">
          <Label htmlFor={`${ID}-member`}>Membre</Label>
          <Combobox
            id={`${ID}-member`}
            options={memberPicker.options}
            value={memberPicker.value ?? ''}
            onChange={(value) => {
              memberPicker.onChange(value)
              // Événements et dernière déclaration changent avec le membre : date et horaires restent.
              setEventChoice(NO_EVENT)
              setTypeChoice(null)
              setErrors({})
            }}
            placeholder="Choisir un membre"
            searchLabel="Rechercher un membre"
            emptyText="Aucun membre ne correspond à cette recherche."
            aria-describedby={lockedBy}
            disabled={busy}
          />
          {memberLocked && (
            <p id={memberHelpId} className="text-xs text-muted-foreground">
              Choisissez d&apos;abord un membre : les champs suivants dépendent de lui.
            </p>
          )}
        </div>
      )}

      {(options.length > 1 || memberLocked) && (
        <div className="space-y-2">
          <Label htmlFor={`${ID}-event`}>Événement (facultatif)</Label>
          <Combobox
            id={`${ID}-event`}
            options={options}
            value={eventId ?? NO_EVENT}
            onChange={(value) => {
              setEventChoice(value)
              clear('event')
            }}
            placeholder="Aucun événement"
            searchLabel="Rechercher un événement"
            emptyText="Aucun événement ne correspond à cette recherche."
            aria-invalid={errors.event ? true : undefined}
            aria-describedby={describedBy(lockedBy, errors.event ? eventErrorId : period && eventHelpId)}
            disabled={locked}
          />
          {period && (
            <p id={eventHelpId} className="text-xs text-muted-foreground">
              Événement {period}
            </p>
          )}
          {errors.event && (
            <p id={eventErrorId} className="text-xs text-destructive" role="alert">
              {errors.event}
            </p>
          )}
        </div>
      )}

      {multiType && (
        <div className="space-y-2">
          <HourTypeField
            idPrefix={ID}
            types={types}
            value={typeId ?? null}
            onChange={setTypeChoice}
            disabled={locked}
            aria-describedby={describedBy(lockedBy, typeGone && typeErrorId)}
          />
          {typeGone && (
            <p id={typeErrorId} className="text-xs text-destructive" role="alert">
              Le type choisi a été supprimé, choisissez-en un autre.
            </p>
          )}
        </div>
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Label htmlFor={`${ID}-day`}>Date</Label>
          <OrgHoursNote id={hoursNoteId} />
        </div>
        <DatePicker
          id={`${ID}-day`}
          value={day}
          onChange={(next) => {
            setDay(next)
            clear('day', 'times')
          }}
          minDate={addOrgYears(today, -10)}
          maxDate={today}
          aria-invalid={errors.day ? true : undefined}
          aria-describedby={describedBy(lockedBy, errors.day && dayErrorId, hoursNoteId)}
          disabled={locked}
        />
        {errors.day && (
          <p id={dayErrorId} className="text-xs text-destructive" role="alert">
            {errors.day}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor={`${ID}-start`}>Début</Label>
            <TimePicker
              id={`${ID}-start`}
              value={start}
              onChange={(next) => {
                setStart(next)
                clear('day', 'times')
              }}
              aria-invalid={errors.times ? true : undefined}
              aria-describedby={timesDescribedBy}
              disabled={locked}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${ID}-end`}>Fin</Label>
            <TimePicker
              id={`${ID}-end`}
              value={end}
              onChange={(next) => {
                setEndChoice(next)
                clear('times')
              }}
              aria-invalid={errors.times ? true : undefined}
              aria-describedby={timesDescribedBy}
              disabled={locked}
            />
          </div>
        </div>
        {duration !== null && (
          <p id={liveId} className="text-xs text-muted-foreground" aria-live="polite">
            Durée : {formatMinutes(duration)}
            {endsNextDay && (
              <>
                <br />
                Se termine le lendemain à {end}
              </>
            )}
          </p>
        )}
        {errors.times && (
          <p id={timesErrorId} className="text-xs text-destructive" role="alert">
            {errors.times}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${ID}-comment`}>Commentaire (facultatif)</Label>
        <Textarea
          id={`${ID}-comment`}
          rows={3}
          maxLength={HOUR_ENTRY_COMMENT_MAX}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          aria-describedby={describedBy(lockedBy, `${ID}-comment-count`)}
          disabled={locked}
        />
        <p id={`${ID}-comment-count`} className="text-xs text-muted-foreground">
          {comment.length}/{HOUR_ENTRY_COMMENT_MAX} caractères
        </p>
        {/* Annonce à l'approche puis à l'atteinte de la limite, pas à chaque frappe :
            la saisie au-delà est ignorée sans autre retour pour un lecteur d'écran. */}
        <p className="sr-only" aria-live="polite">
          {comment.length >= HOUR_ENTRY_COMMENT_MAX
            ? `Limite de ${HOUR_ENTRY_COMMENT_MAX} caractères atteinte : la suite n'est pas prise en compte.`
            : comment.length >= HOUR_ENTRY_COMMENT_MAX - COMMENT_WARN
              ? `Moins de ${COMMENT_WARN} caractères restants.`
              : ''}
        </p>
      </div>

      {validationPaused && (
        <Banner variant="warning" role="status">
          <BannerDescription>{OFFLINE_VALIDATION_TEXT}</BannerDescription>
        </Banner>
      )}
      {/* Motif du blocage : frère qui précède le pied, jamais un de ses enfants (R11). */}
      {(reason ?? otherActionBlocked) && (
        <p id={reasonId} className="text-xs text-muted-foreground">
          {reason ?? otherActionBlocked}
        </p>
      )}
      {/* À gauche, la déclaration entière ; à droite, la saisie en cours. */}
      <Footer className="max-sm:[&>button]:flex-1">
        {editing && onDelete && !onReject && (
          <Button type="button" variant="outline-destructive" className={onDuplicate ? undefined : 'sm:mr-auto'} onClick={() => onDelete(editing)} disabled={busy}>
            Supprimer
          </Button>
        )}
        {/* Sur téléphone, les deux actions destructives se partagent une ligne, sous « Annuler ». */}
        {editing && onDelete && onReject && (
          <div className="flex gap-2 max-sm:[&>button]:flex-1 sm:mr-auto">
            <Button type="button" variant="outline-destructive" onClick={() => onDelete(editing)} disabled={busy}>
              Supprimer
            </Button>
            <Button
              type="button"
              variant="outline-destructive"
              onClick={() => onReject(editing)}
              disabled={!unchanged || busy}
              aria-describedby={otherActionBlocked && !reason ? reasonId : undefined}
            >
              Refuser
            </Button>
          </div>
        )}
        {editing && onDuplicate && (
          <Button
            type="button"
            variant="outline"
            className="sm:mr-auto"
            onClick={() => onDuplicate(editing)}
            disabled={!unchanged || busy}
            aria-describedby={otherActionBlocked && !reason ? reasonId : undefined}
          >
            Dupliquer
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onClose} disabled={busy && !validationPaused}>
          Annuler
        </Button>
        <Button
          type="submit"
          disabled={reason !== null || !typeId || busy}
          aria-describedby={reason ? reasonId : undefined}
        >
          {busy && !validationPaused
            ? onValidate
              ? 'Validation…'
              : 'Enregistrement…'
            : !typeId && !typeGone
              ? 'Chargement…'
              : onValidate
                ? 'Valider'
                : 'Enregistrer'}
        </Button>
      </Footer>
    </form>
  )
}
