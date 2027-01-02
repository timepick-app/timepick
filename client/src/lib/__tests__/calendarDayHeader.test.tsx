import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { CALENDAR_VIEWS, renderWeekDayHeader } from '../calendarDayHeader'
import type { DayHeaderContentArg } from '@fullcalendar/core'

describe('titre de la vue Semaine', () => {
  const { titleFormat } = CALENDAR_VIEWS.timeGridWeek
  it.each([
    ['2027-02-01', '2027-02-07', '1er – 7 févr. 2027'],
    ['2027-01-04', '2027-01-10', '4 – 10 janv. 2027'],
    ['2027-07-26', '2027-08-01', '26 juil. – 1er août 2027'],
    ['2026-12-28', '2027-01-03', '28 déc. 2026 – 3 janv. 2027'],
  ])('%s → %s : « %s »', (start, end, expected) => {
    const arg = { start: { marker: new Date(start) }, end: { marker: new Date(end) } }
    expect(titleFormat(arg as unknown as Parameters<typeof titleFormat>[0])).toBe(expected)
  })
})

describe('titre de la fenêtre « +N » d’un jour', () => {
  it.each(Object.entries(CALENDAR_VIEWS))('vue %s : « 1er » le premier du mois seulement', (_view, { dayPopoverFormat }) => {
    const title = (day: string) =>
      dayPopoverFormat({ start: { marker: new Date(day) } } as unknown as Parameters<typeof dayPopoverFormat>[0])
    expect(title('2026-07-01')).toBe('1er juillet 2026')
    expect(title('2026-07-11')).toBe('11 juillet 2026')
  })
})

/**
 * Fabrique un faux `DayHeaderContentArg`. Seuls `view.type` et `date` sont
 * pertinents pour `renderWeekDayHeader` ; `text` sert de sentinel pour vérifier
 * le passe-plat des vues autres que la Semaine.
 */
function makeArg(viewType: string, date: Date) {
  return {
    date,
    view: { type: viewType },
    text: 'DEFAULT',
  } as unknown as DayHeaderContentArg
}

describe('renderWeekDayHeader', () => {
  // Marqueur FullCalendar (AD-5) du mardi 23/06/2026 : minuit en composantes
  // UTC. Lu dans le fuseau du process (America/New_York), il donnerait le
  // lundi 22.
  const tuesday = new Date(Date.UTC(2026, 5, 23))

  it('vue Semaine (timeGridWeek) : sépare le libellé (« mar. ») du numéro (« 23 ») et supprime le mois', () => {
    const out = renderWeekDayHeader(makeArg('timeGridWeek', tuesday))
    const { container } = render(<>{out}</>)

    expect(container.querySelector('.tp-week-weekday')?.textContent).toBe('mar.')
    expect(container.querySelector('.tp-week-daynum')?.textContent).toBe('23')
    // Le mois (« /06 ») ne doit plus apparaître dans l'en-tête.
    expect(container.textContent).not.toContain('/06')
  })

  it('vue Mois (dayGridMonth) : passe-plat du texte par défaut (`arg.text`)', () => {
    const out = renderWeekDayHeader(makeArg('dayGridMonth', tuesday))
    expect(out).toBe('DEFAULT')
  })
})
