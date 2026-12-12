import type { LocaleInput } from '@fullcalendar/core'
import frLocale from '@fullcalendar/core/locales/fr'

/** « 09:00 » : notation des horaires de l'application (`formatOrgTime`). */
const TIME_FORMAT = { hour: '2-digit', minute: '2-digit', hour12: false } as const

/**
 * Locale française de FullCalendar, complétée des libellés accessibles que
 * `locales/fr` omet et que FullCalendar reprend alors de l'anglais : bouton de
 * fermeture du panneau « +N en plus » (« Close »), libellés d'heure et
 * d'événement. Graduations et heures d'événement en « 09:00 » : le format
 * par défaut écrit « 09 h » en français. Unique locale passée aux calendriers
 * de l'application.
 */
export const fullCalendarFr: LocaleInput = {
  ...frLocale,
  closeHint: 'Fermer',
  timeHint: 'Heure',
  eventHint: 'Événement',
  slotLabelFormat: TIME_FORMAT,
  eventTimeFormat: TIME_FORMAT,
}
