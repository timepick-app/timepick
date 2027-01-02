import type { DayHeaderContentArg, FormatterInput } from '@fullcalendar/core'
import { fr } from 'date-fns/locale'
import { formatOrgDay, orgDayNumber, orgDayOfMarker } from '@/lib/orgTime'

type TitleFormatter = Extract<FormatterInput, (...args: never[]) => string>

/**
 * Titre de la vue Semaine, « 1er – 7 févr. 2027 », « 30 nov. – 6 déc. 2026 » :
 * le format par défaut de FullCalendar écrit « 1 » et non « 1er ».
 */
const weekTitle: TitleFormatter = ({ start, end }) => {
  const first = orgDayOfMarker(start.marker)
  const last = orgDayOfMarker((end ?? start).marker)
  const to = formatOrgDay(last, 'd MMM yyyy', { locale: fr })
  if (first.slice(0, 7) === last.slice(0, 7)) return `${orgDayNumber(first)} – ${to}`
  return `${formatOrgDay(first, first.slice(0, 4) === last.slice(0, 4) ? 'd MMM' : 'd MMM yyyy', { locale: fr })} – ${to}`
}

/** Titre de la fenêtre « +N » d'un jour, « 1er juillet 2026 », pour la même raison. */
const dayPopoverFormat: TitleFormatter = ({ start }) => formatOrgDay(orgDayOfMarker(start.marker), 'd MMMM yyyy', { locale: fr })

/** Prop `views` commune aux calendriers. */
export const CALENDAR_VIEWS = {
  timeGridWeek: { titleFormat: weekTitle, dayPopoverFormat },
  dayGridMonth: { dayPopoverFormat },
  multiMonthYear: { dayPopoverFormat },
}

/**
 * Rendu personnalisé des en-têtes de jour pour la vue Semaine (timeGridWeek) —
 * partagé par les deux calendriers (admin SlotCalendar + public CalendarView)
 * afin que le marqueur « aujourd'hui » reste IDENTIQUE à la vue Mois.
 *
 * - Supprime le mois (« mar. 23/06 » → « mar. 23 ») : tâche Drawbridge #19.
 * - Sépare le libellé du jour (« mar. ») et le numéro (« 23 ») dans deux spans ;
 *   le numéro porte `.tp-week-daynum`, ciblé en CSS pour la pastille rouge
 *   (règle groupée avec la pastille de la vue Mois dans index.css).
 * - Toute autre vue (Mois/Année/Jour) garde le rendu par défaut (`arg.text`).
 * - `arg.date` est un marqueur FullCalendar (AD-5) : lu par `orgDayOfMarker`,
 *   jamais dans le fuseau du navigateur.
 */
export function renderWeekDayHeader(arg: DayHeaderContentArg) {
  if (arg.view.type !== 'timeGridWeek') return arg.text
  const day = orgDayOfMarker(arg.date)
  const weekday = formatOrgDay(day, 'EEE', { locale: fr })
  const dayNumber = formatOrgDay(day, 'd')
  return (
    <span className="tp-week-dayheader">
      <span className="tp-week-weekday">{weekday}</span>
      <span className="tp-week-daynum">{dayNumber}</span>
    </span>
  )
}
