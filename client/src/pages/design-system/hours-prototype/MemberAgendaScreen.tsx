import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Typography } from '@/components/ui/typography'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { orgToday } from '@/lib/orgTime'
import { useDeclarationForm } from './DeclarationFormHost'
import { HoursTotals } from './HoursTotals'
import { useSelectedExercise } from './exercise'
import { ExerciseSelect } from './exerciseSelect'
import {
  BASE,
  CURRENT_MEMBER_ID,
  entriesForMember,
  fmtDay,
  totalsByType,
  type ProtoSlot,
} from './model'
import { PageHeader } from './PageHeader'
import { useHoursStore } from './store'

function SlotRow({
  slot,
  eventName,
  absent,
}: {
  slot: ProtoSlot
  eventName: string
  absent?: boolean
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <span className="w-16 shrink-0 text-sm font-medium">
        {fmtDay(slot.day, 'dd MMM')}
      </span>
      <span className="text-sm tabular-nums">
        {slot.start} → {slot.end}
      </span>
      <span className="flex min-w-0 flex-1 basis-40 items-center gap-2">
        <span className="truncate text-sm text-muted-foreground">
          {eventName}
        </span>
        {absent && (
          <Badge variant="error" appearance="soft">
            Absent
          </Badge>
        )}
      </span>
    </li>
  )
}

/** Mon agenda (`/me`) : synthèse des heures par type et accès direct à la déclaration. */
export function MemberAgendaScreen() {
  const { state } = useHoursStore()
  const { openCreate } = useDeclarationForm()
  const { exercise } = useSelectedExercise()
  const today = orgToday()

  const bookedIds = new Set(
    state.bookings
      .filter((b) => b.memberId === CURRENT_MEMBER_ID)
      .map((b) => b.slotId),
  )
  const upcoming = state.bookings
    .filter((b) => b.memberId === CURRENT_MEMBER_ID)
    .map((b) => ({
      booking: b,
      slot: state.slots.find((s) => s.id === b.slotId)!,
    }))
    .filter(({ slot }) => slot.day >= today)
    .sort(
      (a, b) =>
        a.slot.day.localeCompare(b.slot.day) ||
        a.slot.start.localeCompare(b.slot.start),
    )
  const free = state.slots
    .filter((s) => s.day >= today && !bookedIds.has(s.id))
    .filter((s) =>
      state.events
        .find((e) => e.id === s.eventId)
        ?.invitedIds.includes(CURRENT_MEMBER_ID),
    )
  const totals = totalsByType(
    entriesForMember(state, CURRENT_MEMBER_ID),
    exercise,
  )
  const eventTitle = (id: string) => state.events.find((e) => e.id === id)!.name

  return (
    <div className="space-y-6">
      <PageHeader
        title="Mon agenda"
        titleAside={<OrgHoursNote />}
        actions={
          <Button onClick={() => openCreate()}>Déclarer des heures</Button>
        }
      />
      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
        <Card className="md:col-span-3">
          <CardHeader>
            <CardTitle as="h2">Mes prochains créneaux</CardTitle>
            <CardDescription>
              Tous événements confondus, triés par date
            </CardDescription>
          </CardHeader>
          <CardContent>
            {upcoming.length === 0 ? (
              <Typography variant="body" color="muted">
                Aucun créneau à venir.
              </Typography>
            ) : (
              <ul>
                {upcoming.map(({ booking, slot }, index) => (
                  <Fragment key={booking.id}>
                    {index > 0 && <Separator />}
                    <SlotRow slot={slot} eventName={eventTitle(slot.eventId)} />
                  </Fragment>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle as="h2">Mes heures</CardTitle>
            <CardDescription>
              Créneaux terminés et heures déclarées, absences exclues
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <ExerciseSelect id="agenda-exercise" className="w-full" />
            <HoursTotals state={state} totals={totals} exercise={exercise} />
            <Button asChild variant="link" size="sm" className="px-0">
              <Link to={`${BASE}/me/heures`}>Voir le détail</Link>
            </Button>
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle as="h2">Prochainement sans réservation</CardTitle>
            <CardDescription>
              Créneaux libres dans vos événements
            </CardDescription>
          </CardHeader>
          <CardContent>
            {free.length === 0 ? (
              <Typography variant="body" color="muted">
                Aucun créneau disponible pour le moment.
              </Typography>
            ) : (
              <ul>
                {free.map((slot, index) => (
                  <Fragment key={slot.id}>
                    {index > 0 && <Separator />}
                    <SlotRow slot={slot} eventName={eventTitle(slot.eventId)} />
                  </Fragment>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
