import { useState, type FormEvent } from 'react'
import { Copy, MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { formatMinutes } from '@/lib/formatMinutes'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { Button } from '@/components/ui/button'
import { DatePicker } from '@/components/ui/date-picker'
import { DialogFooter } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { SheetFooter } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { TimePicker } from '@/components/ui/time-picker'
import { orgHoursMention, orgToday, type OrgDay } from '@/lib/orgTime'
import { Combobox, type ComboboxOption } from '@/components/ui/combobox'
import { HourTypeField } from './HourTypeField'
import {
  addMinutesToTime,
  defaultType,
  durationMinutes,
  endsInFuture,
  endsNextDay,
  eventPeriod,
  invitedEvents,
  lastDeclaration,
  memberName,
  traceText,
  typeName,
  type Declaration,
} from './model'
import { useHoursStore } from './store'

export interface FormPrefill {
  eventId?: string | null
  typeId?: string
  day?: OrgDay
  start?: string
  end?: string
  comment?: string
}

interface DeclarationFormProps {
  container: 'dialog' | 'sheet'
  /** Préfixe des `id` (plusieurs formulaires ne coexistent jamais, mais le lien label/champ doit rester unique). */
  idPrefix: string
  actor: 'member' | 'admin'
  /** `null` : membre pas encore choisi (ajout depuis l'en-tête admin). */
  memberId: string | null
  /** Présent : premier champ « Membre », liste déroulante avec recherche. */
  memberPicker?: { onChange: (memberId: string) => void }
  editing: Declaration | null
  prefill?: FormPrefill
  onDone: () => void
  onCancel: () => void
  onDelete?: (declaration: Declaration) => void
  onDuplicate?: (declaration: Declaration) => void
}

const COMMENT_MAX = 500
/** Option « Aucun événement » : la primitive exige une valeur non vide. */
const NO_EVENT = 'none'

/**
 * Formulaire de déclaration d'heures (création, modification, duplication),
 * partagé par le Dialog et le Sheet bas du membre et par le panneau admin.
 * Valeurs dérivées plutôt qu'écrites : le type proposé suit l'événement tant
 * que le membre n'a pas choisi, la fin suit le début tant qu'elle n'est pas
 * saisie.
 */
export function DeclarationForm({
  container,
  idPrefix,
  actor,
  memberId,
  memberPicker,
  editing,
  prefill,
  onDone,
  onCancel,
  onDelete,
  onDuplicate,
}: DeclarationFormProps) {
  const { state, submitDeclaration } = useHoursStore()
  const initial: FormPrefill = editing ?? prefill ?? {}
  const [eventId, setEventId] = useState<string>(initial.eventId ?? '')
  const [typeChoice, setTypeChoice] = useState<string | null>(
    initial.typeId ?? null,
  )
  const [day, setDay] = useState<OrgDay | null>(initial.day ?? orgToday())
  const [start, setStart] = useState(initial.start ?? '')
  const [endChoice, setEndChoice] = useState<string | null>(initial.end ?? null)
  const [comment, setComment] = useState(initial.comment ?? '')
  const [conflict, setConflict] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const memberLocked = memberId === null
  const events = invitedEvents(state, memberId)
  const multiType = state.types.length >= 2
  const selectedEvent = events.find((e) => e.id === eventId)
  const last = memberId ? lastDeclaration(state, memberId) : null

  const typeId =
    typeChoice ?? selectedEvent?.typeId ?? last?.typeId ?? defaultType(state).id
  const end =
    endChoice ??
    (start && last
      ? addMinutesToTime(start, durationMinutes(last.start, last.end))
      : '')

  const p = idPrefix
  const hoursNoteId = orgHoursMention() ? `${p}-hours-note` : undefined
  const conflictId = `${p}-conflict`
  const liveId = `${p}-live`
  const reasonId = `${p}-reason`

  const today = orgToday()
  const reason = memberLocked
    ? 'Choisissez un membre pour continuer.'
    : !day
      ? 'Choisissez une date.'
      : !start || !end
        ? 'Choisissez une heure de début et une heure de fin.'
        : endsInFuture(day, start, end)
          ? 'La fin doit être déjà passée : on déclare des heures faites.'
          : null

  const eventOptions: ComboboxOption[] = [
    { value: NO_EVENT, label: 'Aucun événement' },
    ...[...events]
      .sort((a, b) => {
        const aOpen = a.endsOn >= today
        const bOpen = b.endsOn >= today
        if (aOpen !== bOpen) return aOpen ? -1 : 1
        return aOpen
          ? a.startsOn.localeCompare(b.startsOn)
          : b.startsOn.localeCompare(a.startsOn)
      })
      .map((e) => ({
        value: e.id,
        label: e.name,
        group: e.endsOn >= today ? 'En cours et à venir' : 'Passés',
      })),
  ]

  const clearConflict = () => setConflict(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (reason !== null || !memberId || !day) return
    setSubmitting(true)
    const result = await submitDeclaration(
      {
        memberId,
        eventId: eventId || null,
        typeId,
        day,
        start,
        end,
        comment: comment.trim(),
      },
      actor,
      editing?.id ?? null,
    )
    setSubmitting(false)
    if (result.ok) {
      if (editing) toast.success('Déclaration modifiée.')
      else {
        const type = multiType ? `, ${typeName(state, typeId)}` : ''
        toast.success(
          `Déclaration enregistrée : ${formatMinutes(result.minutes)}${type}.`,
        )
      }
      onDone()
    } else if (result.reason === 'conflict') {
      setConflict(result.message)
    } else {
      toast.error(
        "L'enregistrement a échoué. Votre saisie est toujours à l'écran, réessayez.",
      )
    }
  }

  const FooterComponent = container === 'dialog' ? DialogFooter : SheetFooter
  const trace = editing ? traceText(editing, actor) : null
  const duration = start && end ? durationMinutes(start, end) : null
  const describedBy = conflict
    ? conflictId
    : duration !== null
      ? liveId
      : hoursNoteId

  return (
    <form
      onSubmit={submit}
      className={container === 'dialog' ? 'space-y-4' : 'space-y-6'}
      noValidate
    >
      {editing && (trace || onDuplicate) && (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">{trace}</p>
          {onDuplicate && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Autres actions"
                  className="ml-auto"
                >
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => onDuplicate(editing)}>
                  <Copy aria-hidden="true" />
                  Dupliquer pour une autre date
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}

      {memberPicker && (
        <div className="space-y-2">
          <Label htmlFor={`${p}-member`}>Membre</Label>
          <Combobox
            id={`${p}-member`}
            options={state.members.map((m) => ({
              value: m.id,
              label: memberName(m),
            }))}
            value={memberId ?? ''}
            onChange={(id) => {
              memberPicker.onChange(id)
              setEventId('')
              setTypeChoice(null)
              clearConflict()
            }}
            placeholder="Choisir un membre"
            searchLabel="Rechercher un membre"
            emptyText="Aucun membre ne correspond à cette recherche."
          />
        </div>
      )}

      {(events.length > 0 || memberLocked) && (
        <div className="space-y-2">
          <Label htmlFor={`${p}-event`}>Événement (facultatif)</Label>
          <Combobox
            id={`${p}-event`}
            options={eventOptions}
            value={eventId || NO_EVENT}
            onChange={(value) => setEventId(value === NO_EVENT ? '' : value)}
            placeholder="Aucun événement"
            searchLabel="Rechercher un événement"
            emptyText="Aucun événement ne correspond à cette recherche."
            disabled={memberLocked}
            aria-describedby={selectedEvent ? `${p}-event-help` : undefined}
          />
          {selectedEvent && (
            <p id={`${p}-event-help`} className="text-xs text-muted-foreground">
              Événement {eventPeriod(selectedEvent)}
            </p>
          )}
        </div>
      )}

      {multiType && (
        <HourTypeField
          idPrefix={p}
          types={state.types}
          value={typeId}
          onChange={setTypeChoice}
          disabled={memberLocked}
        />
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Label htmlFor={`${p}-day`}>Date</Label>
          <OrgHoursNote id={hoursNoteId} />
        </div>
        <DatePicker
          id={`${p}-day`}
          value={day}
          onChange={(next) => {
            setDay(next)
            clearConflict()
          }}
          maxDate={today}
          disabled={memberLocked}
          aria-describedby={hoursNoteId}
        />
      </div>

      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor={`${p}-start`}>Début</Label>
            <TimePicker
              id={`${p}-start`}
              value={start}
              onChange={(next) => {
                setStart(next)
                clearConflict()
              }}
              disabled={memberLocked}
              aria-invalid={conflict ? true : undefined}
              aria-describedby={describedBy}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${p}-end`}>Fin</Label>
            <TimePicker
              id={`${p}-end`}
              value={end}
              onChange={(next) => {
                setEndChoice(next)
                clearConflict()
              }}
              disabled={memberLocked}
              aria-invalid={conflict ? true : undefined}
              aria-describedby={describedBy}
            />
          </div>
        </div>
        {duration !== null && (
          <p
            id={liveId}
            className="text-xs text-muted-foreground"
            aria-live="polite"
          >
            Durée : {formatMinutes(duration)}
            {endsNextDay(start, end) && (
              <>
                <br />
                Se termine le lendemain à {end}
              </>
            )}
          </p>
        )}
        {conflict && (
          <p id={conflictId} className="text-xs text-destructive" role="alert">
            {conflict}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${p}-comment`}>Commentaire (facultatif)</Label>
        <Textarea
          id={`${p}-comment`}
          rows={3}
          maxLength={COMMENT_MAX}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          disabled={memberLocked}
          aria-describedby={`${p}-comment-count`}
        />
        <p id={`${p}-comment-count`} className="text-xs text-muted-foreground">
          {comment.length}/{COMMENT_MAX} caractères
        </p>
      </div>

      {/* Motif du blocage : frère qui précède le footer, jamais un de ses enfants. */}
      {reason && (
        <p id={reasonId} className="text-xs text-muted-foreground">
          {reason}
        </p>
      )}
      <FooterComponent className="max-sm:[&>button]:flex-1">
        {editing && onDelete && (
          <Button
            type="button"
            variant="outline-destructive"
            className="sm:mr-auto"
            onClick={() => onDelete(editing)}
            disabled={submitting}
          >
            Supprimer
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={submitting}
        >
          Annuler
        </Button>
        <Button
          type="submit"
          disabled={reason !== null || submitting}
          aria-describedby={reason ? reasonId : undefined}
        >
          {submitting ? 'Enregistrement…' : 'Enregistrer'}
        </Button>
      </FooterComponent>
    </form>
  )
}
