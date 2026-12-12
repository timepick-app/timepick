import { useLayoutEffect, useMemo, useRef } from 'react'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import timeGridPlugin from '@fullcalendar/timegrid'
import interactionPlugin from '@fullcalendar/interaction'
import frLocale from '@fullcalendar/core/locales/fr'
import type {
  DateSelectArg,
  EventClickArg,
  EventContentArg,
} from '@fullcalendar/core'
import type { DateClickArg } from '@fullcalendar/interaction'
import {
  addOrgDays,
  getOrgTimezone,
  orgDayOfMarker,
  orgToday,
  orgWallNow,
  type OrgDay,
} from '@/lib/orgTime'
import {
  endDayOf,
  eventName,
  type Declaration,
  type Exercise,
  type HourEntry,
  type ProtoState,
} from './model'
import { HourTypeDot } from '@/components/hours/HourTypeDot'

const PLUGINS = [dayGridPlugin, timeGridPlugin, interactionPlugin]
const LOCALES = [frLocale]
const BUTTON_TEXT = { today: "Aujourd'hui" }
const VIEWS = { timeGridWeek: { titleFormat: { year: 'numeric', month: 'short', day: 'numeric' } } } as const
const HEADER_TOOLBAR = { left: 'prev,next today', center: 'title', right: '' }

interface HoursCalendarProps {
  state: ProtoState
  entries: HourEntry[]
  exercise: Exercise
  view: 'calendar' | 'week'
  onPickDay: (day: OrgDay) => void
  onPickRange: (range: { day: OrgDay; start: string; end: string }) => void
  onOpenDeclaration: (declaration: Declaration) => void
  onOpenEvent: (eventId: string) => void
}

function entryTitle(state: ProtoState, entry: HourEntry): string {
  return eventName(state, entry.eventId) ?? 'Heure déclarée'
}

/**
 * Calendrier de l'exercice (mois et semaine) en heure de l'organisation.
 * Plein = créneau réalisé, atténué = absence, contour = heure déclarée ; avec
 * plusieurs types, la pastille du type (code + couleur) est portée par le bloc ; légende au-dessus.
 */
export function HoursCalendar({
  state,
  entries,
  exercise,
  view,
  onPickDay,
  onPickRange,
  onOpenDeclaration,
  onOpenEvent,
}: HoursCalendarProps) {
  const calendarRef = useRef<FullCalendar>(null)
  const today = orgToday()
  const multiType = state.types.length >= 2

  const events = useMemo(
    () =>
      entries.map((entry) => ({
        id: `${entry.kind}-${entry.id}`,
        start: `${entry.day}T${entry.start}:00`,
        end: `${endDayOf(entry.day, entry.start, entry.end)}T${entry.end}:00`,
        classNames: [
          entry.kind === 'declaration'
            ? 'hp-declared'
            : entry.absent
              ? 'hp-absent'
              : 'hp-slot',
        ],
        extendedProps: { entry },
      })),
    [entries],
  )

  const inRange = today >= exercise.startsOn && today <= exercise.endsOn
  const validRange = useMemo(
    () => ({ start: exercise.startsOn, end: addOrgDays(exercise.endsOn, 1) }),
    [exercise],
  )

  // Bascule mois ↔ semaine sans remonter le calendrier.
  useLayoutEffect(() => {
    const api = calendarRef.current?.getApi()
    const target = view === 'week' ? 'timeGridWeek' : 'dayGridMonth'
    if (api && api.view.type !== target) api.changeView(target)
  }, [view])

  const renderContent = (arg: EventContentArg) => {
    const entry = arg.event.extendedProps.entry as HourEntry
    const title = entryTitle(state, entry)
    const type = multiType
      ? state.types.find((t) => t.id === entry.typeId)
      : undefined
    return (
      <div className="hp-event-content">
        {type && <HourTypeDot type={type} types={state.types} />}
        <span className="hp-event-title">{title}</span>
        <span className="hp-event-time">
          {entry.start}–{entry.end}
        </span>
        {entry.absent && <span className="hp-event-extra">Absent</span>}
      </div>
    )
  }

  const handleEventClick = (info: EventClickArg) => {
    const entry = info.event.extendedProps.entry as HourEntry
    if (entry.declaration) onOpenDeclaration(entry.declaration)
    else if (entry.eventId) onOpenEvent(entry.eventId)
  }

  // Un clic sur un jour ne propose rien après aujourd'hui ; en semaine, c'est `select` qui ouvre le formulaire.
  const handleDateClick = (info: DateClickArg) => {
    if (info.view.type !== 'dayGridMonth') return
    const day = orgDayOfMarker(info.dateStr)
    if (day <= today) onPickDay(day)
  }

  const handleSelect = (info: DateSelectArg) => {
    const day = orgDayOfMarker(info.startStr)
    const clock = (value: string) =>
      /T(\d{2}:\d{2})/.exec(value)?.[1] ?? '00:00'
    onPickRange({ day, start: clock(info.startStr), end: clock(info.endStr) })
    info.view.calendar.unselect()
  }

  return (
    <div className={view === 'week' ? 'overflow-x-auto' : undefined}>
      {multiType && (
        <ul
          aria-label="Légende des types d'heures"
          className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"
        >
          {state.types.map((t) => (
            <li key={t.id} className="flex items-center gap-2">
              <HourTypeDot type={t} types={state.types} decorative />
              {t.name}
            </li>
          ))}
        </ul>
      )}
      <div
        className={`hp-calendar tp-calendar ${view === 'week' ? 'hp-week min-w-[640px]' : ''}`}
      >
        <FullCalendar
          ref={calendarRef}
          key={exercise.id}
          plugins={PLUGINS}
          initialView={view === 'week' ? 'timeGridWeek' : 'dayGridMonth'}
          locale="fr"
          locales={LOCALES}
          timeZone={getOrgTimezone()}
          now={orgWallNow}
          events={events}
          validRange={validRange}
          initialDate={inRange ? today : exercise.startsOn}
          headerToolbar={HEADER_TOOLBAR}
          buttonText={BUTTON_TEXT}
          firstDay={1}
          height={view === 'week' ? 640 : 'auto'}
          allDaySlot={false}
          slotDuration="01:00:00"
          snapDuration="00:15:00"
          scrollTime="08:00:00"
          eventDisplay="block"
          eventInteractive
          dayMaxEvents={3}
          slotEventOverlap={false}
          eventMinHeight={24}
          views={VIEWS}
          selectable={view === 'week'}
          selectAllow={(span) => orgDayOfMarker(span.start) <= today}
          dateClick={handleDateClick}
          select={handleSelect}
          eventClick={handleEventClick}
          eventContent={renderContent}
          dayCellClassNames={(arg) =>
            orgDayOfMarker(arg.date) <= today
              ? ['hp-day-open']
              : ['hp-day-future']
          }
        />
      </div>
      <style>{`
        .hp-calendar { --fc-hour-height: 2.5rem; }
        .hp-calendar .fc { font-family: inherit; }
        .hp-calendar .fc-theme-standard td,
        .hp-calendar .fc-theme-standard th,
        .hp-calendar .fc-theme-standard .fc-scrollgrid { border-color: hsl(var(--border)); }
        .hp-calendar .fc-daygrid-day-number { color: hsl(var(--foreground)); text-decoration: none; }
        .hp-calendar .fc-col-header-cell-cushion { color: hsl(var(--foreground)); text-decoration: none; }
        .hp-calendar .fc .fc-daygrid-day.fc-day-past { opacity: 1; background-color: transparent; }
        .hp-calendar .fc .fc-daygrid-day.fc-day-past .fc-daygrid-day-number { color: hsl(var(--foreground)); }
        .hp-calendar .fc .fc-daygrid-day.hp-day-future { background-color: hsl(var(--muted) / 0.4); }
        .hp-calendar .fc .fc-daygrid-day.hp-day-future .fc-daygrid-day-number { color: hsl(var(--muted-foreground)); }
        .hp-calendar .hp-day-open { cursor: pointer; }
        .hp-calendar .hp-day-open:hover { background: hsl(var(--muted) / 0.5); }
        .hp-calendar .hp-day-future { cursor: default; }
        .hp-calendar .fc-day-disabled { background: hsl(var(--muted) / 0.4); }
        .hp-calendar .fc-event { cursor: pointer; border-width: 1px; margin: 1px 2px; }
        .hp-calendar .fc-event.hp-slot {
          --fc-event-bg-color: hsl(var(--slot-available));
          --fc-event-border-color: hsl(var(--slot-available));
          --fc-event-text-color: hsl(var(--foreground));
        }
        .hp-calendar .fc-event.hp-absent {
          --fc-event-bg-color: hsl(var(--muted));
          --fc-event-border-color: hsl(var(--muted-foreground));
          --fc-event-text-color: hsl(var(--foreground));
          border-style: dashed;
        }
        .hp-calendar .fc-event.hp-declared {
          --fc-event-bg-color: hsl(var(--background));
          --fc-event-border-color: hsl(var(--foreground));
          --fc-event-text-color: hsl(var(--foreground));
          border-width: 2px;
        }
        .hp-calendar .hp-event-content { display: flex; flex-wrap: wrap; align-items: center; gap: 0 0.375rem; min-width: 0; max-width: 100%; overflow: hidden; padding: 0 0.125rem; font-size: 0.7rem; line-height: 1.15; }
        .hp-calendar .hp-event-title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 0 1 auto; min-width: 0; }
        .hp-calendar .hp-event-extra { font-weight: 500; white-space: nowrap; }
        .hp-calendar .hp-event-time { white-space: nowrap; font-variant-numeric: tabular-nums; }
        .hp-calendar .fc-timegrid-event .hp-event-content { gap: 0 0.25rem; }
        .hp-calendar .fc-timegrid-event .hp-event-title { flex: 1 1 0; }
        .hp-calendar .fc-timegrid-event .hp-event-time { flex-basis: 100%; }
        .hp-calendar .fc-timegrid-slot { height: 3.25rem; }
        .hp-calendar.hp-week .fc-toolbar-title { text-transform: none; }
        .hp-calendar .fc-daygrid-event .hp-event-content { flex-wrap: nowrap; }
        .hp-calendar .fc-daygrid-event .hp-event-time { display: none; }
        .hp-calendar .fc-daygrid-event .hp-event-title { flex: 0 1 auto; min-width: 0; }
        .hp-calendar .fc-daygrid-event .hp-event-extra { flex: none; }
        .hp-calendar .fc-timegrid-slot-label-cushion { color: hsl(var(--muted-foreground)); }
      `}</style>
    </div>
  )
}
