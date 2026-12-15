import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import timeGridPlugin from '@fullcalendar/timegrid'
import interactionPlugin, { type DateClickArg } from '@fullcalendar/interaction'
import type {
  DateSelectArg,
  DateSpanApi,
  EventClickArg,
  EventContentArg,
  EventInput,
  EventMountArg,
  MoreLinkArg,
} from '@fullcalendar/core'
import { fullCalendarFr } from '@/lib/fullCalendarLocale'
import { HourBlock } from '@/components/ui/hour-block'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import type { Exercise, HourType, MyHoursEntryItem, MyHoursItem } from '@timepick/shared'
import {
  addOrgDays,
  formatOrgTime,
  getOrgTimezone,
  orgDayOfMarker,
  orgDayTimeOfMarker,
  orgToday,
  orgWallNow,
  orgWallOf,
  type OrgDay,
} from '@/lib/orgTime'
import type { HourEntryPrefill } from './HourEntryForm'
import { hasSeveralHourTypes, hoursItemTitle } from '@/lib/hourTypes'
import { cn, formatSlotRangeCompact } from '@/lib/utils'
import { HourTypeDot } from './HourTypeDot'

const PLUGINS = [dayGridPlugin, timeGridPlugin, interactionPlugin]
const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const LOCALES = [fullCalendarFr]
const BUTTON_TEXT = { today: "Aujourd'hui" }
const HEADER_TOOLBAR = { left: 'prev,next today', center: 'title', right: '' }
// Titre de semaine abrégé, en minuscules (« 30 nov. – 6 déc. 2026 »).
const VIEWS = { timeGridWeek: { titleFormat: { year: 'numeric', month: 'short', day: 'numeric' } } } as const

interface HoursCalendarProps {
  hourTypes: readonly HourType[]
  items: readonly MyHoursItem[]
  /** Exercice affiché ; `null` : depuis le début, calendrier non borné. */
  exercise: Exercise | null
  view: 'calendar' | 'week'
  /** Clic sur un jour (mois) ou plage glissée (semaine) : ouvre la déclaration préremplie. */
  onDeclare: (prefill: HourEntryPrefill) => void
  /** Clic (ou Entrée, Espace) sur une heure déclarée : ouvre sa modification. */
  onEdit: (item: MyHoursEntryItem) => void
  /** « +N en plus » sous `sm` : la vue semaine s'ouvre sur ce jour, le sélecteur de vue suit. */
  onViewChange: (view: 'week') => void
}

/**
 * Calendrier des heures du membre (Mes heures, spécification § 7.2), en heure
 * de l'organisation : troisième instance FullCalendar, AD-5 du spine fuseau
 * (`timeZone` nommé sans plugin, événements en heure murale `OrgWall`, `now`
 * en fonction). Borné à l'exercice, ouvert sur aujourd'hui s'il le contient,
 * sinon sur son premier jour.
 *
 * Chaque bloc est une `HourBlock` du Design System, à la couleur de son type :
 * créneau réalisé au filet plein, heure déclarée au filet en pointillés,
 * absence neutre avec « Absent ». Avec au moins deux types, la pastille du type
 * dans chaque bloc et une légende au-dessus. Vue mois et panneau du jour :
 * heure de début devant le titre ; vue semaine : titre puis horaire. Un
 * créneau (rôle `link`) ouvre la page de son événement ; une heure déclarée
 * (rôle `button`) ouvre sa modification. Tous les blocs sont focalisables et
 * activables au clavier (Entrée, Espace) ; un clic sur un bloc n'est jamais
 * un clic sur le jour ni le début d'un glissement.
 *
 * Déclaration (FR95, raccourcis d'un geste, jamais seule voie : NFR-HD3) : en
 * vue mois, un clic sur un jour passé ou d'aujourd'hui ; en vue semaine, une
 * plage glissée (un clic simple sélectionne une heure). Les jours futurs et
 * les plages de plus de 24 h ne réagissent pas. Les bornes reçues sont des
 * marqueurs (AD-5 fuseau, coercition UTC) lus par `lib/orgTime.ts` ; le
 * formulaire les convertit par `orgInstantOf`.
 *
 * Sous `sm`, seule la grille défile horizontalement ; en vue semaine, la
 * colonne des heures suit ce défilement (`--tp-axis-x`, index.css) et reste à
 * l'écran.
 */
export function HoursCalendar({ hourTypes, items, exercise, view, onDeclare, onEdit, onViewChange }: HoursCalendarProps) {
  const calendarRef = useRef<FullCalendar>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  // Jour d'un « +N en plus » cliqué sous `sm` : sa colonne est amenée entière à l'écran.
  const focusDayRef = useRef<OrgDay | null>(null)
  const navigate = useNavigate()
  const multiType = hasSeveralHourTypes(hourTypes)
  const today = orgToday()
  const belowSm = useMediaQuery('(max-width: 639.98px)')

  // Sous `sm`, seule la grille défile horizontalement (index.css) : FullCalendar
  // place le panneau « +N en plus » sans tenir compte de ce défilement, qui le
  // décale et le coupe. Le jour s'ouvre alors en vue semaine.
  const handleMoreLinkClick = useCallback(
    (arg: MoreLinkArg) => {
      if (!belowSm) return 'popover'
      focusDayRef.current = orgDayOfMarker(arg.date)
      onViewChange('week')
      return 'timeGridWeek'
    },
    [belowSm, onViewChange],
  )

  /** Décalage horizontal de la grille, suivi par la colonne des heures de la vue semaine. */
  const syncAxis = useCallback((harness: HTMLElement) => {
    rootRef.current?.style.setProperty('--tp-axis-x', `${harness.scrollLeft}px`)
  }, [])

  // Le défilement ne remonte pas : écouté en capture sur le conteneur, quelle que soit la vue.
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const onScroll = (event: Event) => {
      if (event.target instanceof HTMLElement && event.target.classList.contains('fc-view-harness')) syncAxis(event.target)
    }
    root.addEventListener('scroll', onScroll, true)
    return () => root.removeEventListener('scroll', onScroll, true)
  }, [syncAxis])

  const handleDatesSet = () => {
    const root = rootRef.current
    const harness = root?.querySelector<HTMLElement>('.fc-view-harness')
    if (!root || !harness) return
    syncAxis(harness)
    const day = focusDayRef.current
    if (!day) return
    focusDayRef.current = null
    // Après la mise en page de la nouvelle vue : la colonne du jour, entière, à droite de la colonne des heures.
    requestAnimationFrame(() => {
      const column = root.querySelector<HTMLElement>(`.fc-timegrid-col[data-date="${day}"]`)
      if (!column) return
      const axisWidth = root.querySelector<HTMLElement>('.fc-timegrid-slot-label')?.getBoundingClientRect().width ?? 0
      const frame = harness.getBoundingClientRect()
      const rect = column.getBoundingClientRect()
      if (rect.right > frame.right) harness.scrollLeft += rect.right - frame.right
      else if (rect.left < frame.left + axisWidth) harness.scrollLeft -= frame.left + axisWidth - rect.left
      syncAxis(harness)
    })
  }

  const events = useMemo<EventInput[]>(
    () =>
      items.map((item) => ({
        id: `${item.source}-${item.id}`,
        start: orgWallOf(item.startTime),
        end: orgWallOf(item.endTime),
        // Le bloc est peint par `HourBlock` : l'élément FullCalendar reste transparent.
        backgroundColor: 'transparent',
        borderColor: 'transparent',
        classNames: ['tp-hours-item'],
        // Créneaux et heures déclarées mènent quelque part : focalisables et activables au clavier.
        interactive: true,
        extendedProps: { item },
      })),
    [items],
  )

  const range = useMemo(() => {
    if (!exercise) return { validRange: undefined, initialDate: today }
    const startsOn = exercise.startsOn as OrgDay
    const endsOn = exercise.endsOn as OrgDay
    return {
      validRange: { start: startsOn, end: addOrgDays(endsOn, 1) },
      initialDate: today >= startsOn && today <= endsOn ? today : startsOn,
    }
  }, [exercise, today])

  // Bascule mois ↔ semaine sans remonter le calendrier. Hors du cycle de commit
  // de React (microtâche) : le changement de vue redessine les contenus React
  // des événements, que @fullcalendar/react pousse par `flushSync`, interdit
  // pendant un effet (« flushSync was called from inside a lifecycle method »).
  useLayoutEffect(() => {
    const target = view === 'week' ? 'timeGridWeek' : 'dayGridMonth'
    queueMicrotask(() => {
      const api = calendarRef.current?.getApi()
      if (api && api.view.type !== target) api.changeView(target)
    })
  }, [view])

  const renderContent = (arg: EventContentArg) => {
    const item = arg.event.extendedProps.item as MyHoursItem
    const type = hourTypes.find((t) => t.id === item.hourTypeId)
    const kind = item.source === 'entry' ? 'entry' : item.isAbsent ? 'absent' : 'booking'
    const title = hoursItemTitle(item)
    const dot = type && <HourTypeDot type={type} types={hourTypes} />
    // Le titre dit déjà « Heure déclarée » quand l'heure n'a pas d'événement. Parenthèse
    // précédée d'une espace, pas de virgule : le titre est un élément flex, donc un bloc,
    // et Chrome insère une espace entre deux blocs du nom accessible (« 29.5 , heure… »).
    const origin = item.source === 'entry' && item.eventName !== null && <span className="sr-only"> (heure déclarée)</span>
    if (arg.view.type === 'timeGridWeek') {
      const absent = kind === 'absent' && <span className="min-w-0 shrink truncate font-medium">Absent</span>
      const short = (arg.event.end?.getTime() ?? 0) - (arg.event.start?.getTime() ?? 0) < HOUR_MS
      return (
        <HourBlock kind={kind} color={type?.color ?? ''} className="flex-col">
          <span className="flex min-w-0 items-center gap-1">
            {dot}
            <span className="min-w-0 flex-1 truncate font-semibold">{title}</span>
            {origin}
            {absent}
          </span>
          {/* Segment de moins d'une heure : une ligne ; l'horaire reste lu par les technologies d'assistance. */}
          <span className={cn('min-w-0 truncate tabular-nums', short && 'sr-only')}>
            {formatSlotRangeCompact(item.startTime, item.endTime)}
          </span>
        </HourBlock>
      )
    }
    // Vue mois et panneau du jour : pastille et heure de début, puis le titre ; dans une
    // cellule étroite (390 px), titre puis « Absent » passent à la ligne au lieu d'être coupés net.
    return (
      <HourBlock kind={kind} color={type?.color ?? ''} className="flex-wrap items-center gap-y-0.5">
        {dot}
        <span className="shrink-0 tabular-nums">{formatOrgTime(item.startTime)}</span>
        <span className="min-w-0 grow basis-12 truncate font-semibold">{title}</span>
        {origin}
        {kind === 'absent' && <span className="shrink-0 font-medium">Absent</span>}
      </HourBlock>
    )
  }

  // Rôle du bloc : un créneau mène à la page de son événement (lien), une heure déclarée ouvre sa modification (bouton).
  const handleEventDidMount = ({ el, event }: EventMountArg) => {
    el.setAttribute('role', (event.extendedProps.item as MyHoursItem).source === 'entry' ? 'button' : 'link')
  }

  const handleEventClick = (info: EventClickArg) => {
    const item = info.event.extendedProps.item as MyHoursItem
    if (item.source === 'booking') navigate(`/me/events/${item.eventId}`)
    else onEdit(item)
  }

  const handleDateClick = (info: DateClickArg) => {
    // En vue semaine, c'est `select` qui ouvre le formulaire.
    if (info.view.type !== 'dayGridMonth') return
    const day = orgDayOfMarker(info.dateStr)
    if (day <= today) onDeclare({ day })
  }

  const selectAllow = (span: DateSpanApi) =>
    orgDayOfMarker(span.start) <= today && span.end.getTime() - span.start.getTime() <= DAY_MS

  const handleSelect = (info: DateSelectArg) => {
    const start = orgDayTimeOfMarker(info.startStr)
    onDeclare({ day: start.day, start: start.time, end: orgDayTimeOfMarker(info.endStr).time })
    info.view.calendar.unselect()
  }

  return (
    <div>
      {multiType && (
        <ul aria-label="Légende des types d'heures" className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          {hourTypes.map((type) => (
            <li key={type.id} className="flex items-center gap-2">
              <HourTypeDot type={type} types={hourTypes} decorative />
              {type.name}
            </li>
          ))}
        </ul>
      )}
      <div ref={rootRef} className={cn('tp-calendar tp-hours-calendar', view === 'week' && 'tp-hours-week')}>
        <FullCalendar
          ref={calendarRef}
          key={exercise?.id ?? 'all-time'}
          plugins={PLUGINS}
          initialView={view === 'week' ? 'timeGridWeek' : 'dayGridMonth'}
          locale="fr"
          locales={LOCALES}
          timeZone={getOrgTimezone()}
          now={orgWallNow}
          events={events}
          validRange={range.validRange}
          initialDate={range.initialDate}
          headerToolbar={HEADER_TOOLBAR}
          buttonText={BUTTON_TEXT}
          views={VIEWS}
          firstDay={1}
          height={view === 'week' ? 640 : 'auto'}
          allDaySlot={false}
          slotDuration="01:00:00"
          scrollTime="08:00:00"
          // Une heure de nuit (≤ 24 h) reste sur son jour de début en vue mois.
          nextDayThreshold="23:59:59"
          eventDisplay="block"
          dayMaxEvents={3}
          moreLinkClick={handleMoreLinkClick}
          slotEventOverlap={false}
          eventMinHeight={24}
          selectable={view === 'week'}
          selectAllow={selectAllow}
          dateClick={handleDateClick}
          select={handleSelect}
          eventClick={handleEventClick}
          eventContent={renderContent}
          eventDidMount={handleEventDidMount}
          datesSet={handleDatesSet}
        />
      </div>
    </div>
  )
}
