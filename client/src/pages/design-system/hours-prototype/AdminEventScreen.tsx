import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Typography } from '@/components/ui/typography'
import { formatMinutes } from '@/lib/formatMinutes'
import { HourTypeField } from './HourTypeField'
import {
  BASE,
  durationMinutes,
  eventPeriod,
  fmtDay,
  isRealizedSlot,
  slotTypeId,
  typeName,
  type ProtoEvent,
  type ProtoSlot,
  type ProtoState,
} from './model'
import { PageHeader } from './PageHeader'
import { useHoursStore } from './store'

const INHERIT = 'inherit'

/** Minutes réalisées (réservations non absentes d'un créneau terminé) de ces créneaux. */
function realizedMinutes(state: ProtoState, slots: ProtoSlot[]): number {
  return slots
    .filter(isRealizedSlot)
    .reduce(
      (sum, slot) =>
        sum +
        state.bookings.filter((b) => b.slotId === slot.id && !b.absent).length *
          durationMinutes(slot.start, slot.end),
      0,
    )
}

function typeChangeMessage(
  state: ProtoState,
  minutes: number,
  from: string,
  to: string,
): string {
  return `${formatMinutes(minutes)} réalisées passeront de ${typeName(state, from)} à ${typeName(state, to)}, dans tous les exercices.`
}

function SlotTypeDialog({
  event,
  slot,
  onClose,
}: {
  event: ProtoEvent
  slot: ProtoSlot
  onClose: () => void
}) {
  const { state, setSlotType } = useHoursStore()
  const [choice, setChoice] = useState(slot.typeId ?? INHERIT)
  const [confirming, setConfirming] = useState(false)
  const current = slotTypeId(state, slot)
  const next = choice === INHERIT ? event.typeId : choice
  const minutes = realizedMinutes(state, [slot])

  const save = () => {
    setSlotType(slot.id, choice === INHERIT ? null : choice)
    toast.success('Créneau enregistré.')
    onClose()
  }

  if (confirming) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Changer le type de ce créneau ?</DialogTitle>
          <DialogDescription>
            {typeChangeMessage(state, minutes, current, next)}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="max-sm:[&>button]:flex-1">
          <Button variant="outline" onClick={() => setConfirming(false)}>
            Retour
          </Button>
          <Button onClick={save}>Changer le type</Button>
        </DialogFooter>
      </>
    )
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Modifier le créneau</DialogTitle>
        <DialogDescription>
          {fmtDay(slot.day, 'EEEE d MMMM yyyy')}, {slot.start}–{slot.end}.
          Formulaire de créneau réduit au champ Type d'heures.
        </DialogDescription>
      </DialogHeader>
      {state.types.length >= 2 && (
        <div className="space-y-2">
          <HourTypeField
            idPrefix="slot"
            types={state.types}
            value={choice}
            onChange={setChoice}
            leadingOption={{
              value: INHERIT,
              label: `Comme l'événement (${typeName(state, event.typeId)})`,
            }}
          />
        </div>
      )}
      <DialogFooter className="max-sm:[&>button]:flex-1">
        <Button variant="outline" onClick={onClose}>
          Annuler
        </Button>
        <Button
          onClick={() => {
            if (next !== current && minutes > 0) setConfirming(true)
            else save()
          }}
        >
          Enregistrer
        </Button>
      </DialogFooter>
    </>
  )
}

function EventForm({ event }: { event: ProtoEvent }) {
  const { state, setEventType } = useHoursStore()
  const [typeId, setTypeId] = useState(event.typeId)
  const [confirming, setConfirming] = useState(false)
  const [slotDialog, setSlotDialog] = useState<ProtoSlot | null>(null)
  const slots = state.slots.filter((s) => s.eventId === event.id)
  // Seuls les créneaux qui suivent l'événement changent de type avec lui.
  const followers = slots.filter((s) => s.typeId === null)
  const minutes = realizedMinutes(state, followers)
  const multiType = state.types.length >= 2

  const save = () => {
    setEventType(event.id, typeId)
    setConfirming(false)
    toast.success('Événement enregistré.')
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle as="h2">Détails</CardTitle>
          <CardDescription>
            Événement {eventPeriod(event)}. Formulaire réduit au champ Type
            d'heures.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="max-w-lg space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (typeId !== event.typeId && minutes > 0) setConfirming(true)
              else save()
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="event-name">Nom</Label>
              <Input id="event-name" defaultValue={event.name} />
            </div>
            {multiType && (
              <HourTypeField
                idPrefix="event"
                types={state.types}
                value={typeId}
                onChange={setTypeId}
              />
            )}
            <div className="flex flex-wrap justify-end gap-2 max-sm:[&>button]:flex-1">
              <Button type="submit">Enregistrer</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Créneaux</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Horaire</TableHead>
                {multiType && <TableHead>Type d'heures</TableHead>}
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {slots.map((slot) => (
                <TableRow key={slot.id}>
                  <TableCell>{fmtDay(slot.day, 'EEE d MMM')}</TableCell>
                  <TableCell className="tabular-nums">
                    {slot.start}–{slot.end}
                  </TableCell>
                  {multiType && (
                    <TableCell>
                      {slot.typeId === null
                        ? `Comme l'événement (${typeName(state, event.typeId)})`
                        : typeName(state, slot.typeId)}
                    </TableCell>
                  )}
                  <TableCell>
                    <div className="flex justify-end">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Modifier le créneau du ${fmtDay(slot.day, 'd MMMM')}, ${slot.start}–${slot.end}`}
                        onClick={() => setSlotDialog(slot)}
                      >
                        <Pencil aria-hidden="true" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Changer le type de cet événement ?</DialogTitle>
            <DialogDescription>
              {typeChangeMessage(state, minutes, event.typeId, typeId)}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="max-sm:[&>button]:flex-1">
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Annuler
            </Button>
            <Button onClick={save}>Changer le type</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={slotDialog !== null}
        onOpenChange={(open) => !open && setSlotDialog(null)}
      >
        <DialogContent className="sm:max-w-md">
          {slotDialog && (
            <SlotTypeDialog
              event={event}
              slot={slotDialog}
              onClose={() => setSlotDialog(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Formulaire d'événement admin (`/admin/events/:id`), réduit au champ Type d'heures et au créneau. */
export function AdminEventScreen() {
  const { id } = useParams<{ id: string }>()
  const { state } = useHoursStore()
  const navigate = useNavigate()
  const event = state.events.find((e) => e.id === id)

  if (!event) {
    return (
      <Typography variant="body" color="muted">
        Événement introuvable.
      </Typography>
    )
  }

  return (
    <>
      <PageHeader
        title={event.name}
        actions={
          <Select
            value={event.id}
            onValueChange={(next) => navigate(`${BASE}/admin/events/${next}`)}
          >
            <SelectTrigger
              aria-label="Événement"
              className="w-full text-foreground sm:w-[280px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {state.events.map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <EventForm key={`${event.id}-${event.typeId}`} event={event} />
    </>
  )
}
