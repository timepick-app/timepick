import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { Exercise, HourType, MyHoursItem } from '@timepick/shared'
import { setOrgTimezone } from '@/lib/orgTime'
import { HoursCalendar } from '../HoursCalendar'

// jsdom ne fournit pas `matchMedia` : la largeur (sous `sm` ou non) est posée par test.
let belowSm = false
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => belowSm }))

// Vrai FullCalendar (aucun mock) : le jour de chaque bloc est celui de la
// grille rendue. Process en America/New_York (vitest.config.ts), organisation
// à Paris : un navigateur hors du fuseau de l'organisation (AD-10 fuseau).

const TYPES: HourType[] = [
  { id: 't-a', name: 'Associatives', code: 'A', color: 'blue', isDefault: true },
  { id: 't-f', name: 'Formation', code: 'F', color: 'teal', isDefault: false },
]
const EXERCISE: Exercise = {
  id: 'x-2526',
  name: '2025-2026',
  startsOn: '2025-09-01',
  endsOn: '2026-08-31',
  isReference: true,
  isEnded: false,
}

const booking = (o: Partial<MyHoursItem> & { id: string; startTime: string; endTime: string }): MyHoursItem => ({
  source: 'booking',
  hourTypeId: 't-a',
  durationMinutes: 60,
  eventId: 'evt-1',
  eventName: 'Atelier',
  isAbsent: false,
  ...o,
} as MyHoursItem)

const entry = (o: Partial<MyHoursItem> & { id: string; startTime: string; endTime: string }): MyHoursItem => ({
  source: 'entry',
  hourTypeId: 't-f',
  durationMinutes: 60,
  eventId: null,
  eventName: null,
  comment: null,
  status: 'validated',
  reviewedAt: null,
  rejectionReason: null,
  changedByAdmin: null,
  ...o,
} as MyHoursItem)

const onDeclare = vi.fn()
const onEdit = vi.fn()
const onViewChange = vi.fn()

function renderCalendar(
  items: MyHoursItem[],
  types: HourType[] = TYPES,
  view: 'calendar' | 'week' = 'calendar',
  exercise: Exercise | null = EXERCISE,
) {
  return render(
    <MemoryRouter initialEntries={['/me/heures']}>
      <Routes>
        <Route path="/me/heures" element={<HoursCalendar hourTypes={types} items={items} exercise={exercise} view={view} onDeclare={onDeclare} onEdit={onEdit} onViewChange={onViewChange} />} />
        <Route path="/me/events/:id" element={<p>Page de l’événement</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** Cellule du jour `day` (grille mois) qui contient le texte `text`. */
function dayOf(text: string): string | null {
  return screen.getByText(text).closest('td[data-date]')?.getAttribute('data-date') ?? null
}

beforeEach(() => {
  onDeclare.mockReset()
  onEdit.mockReset()
  onViewChange.mockReset()
  belowSm = false
  setOrgTimezone('Europe/Paris')
  // Aujourd'hui = 20 juin 2026 à Paris : le mois de juin s'affiche.
  vi.useFakeTimers({ shouldAdvanceTime: true }).setSystemTime(new Date('2026-06-20T10:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('HoursCalendar — fuseau de l’organisation (AD-5)', () => {
  it('un créneau de 23:30 (Paris) tombe sur son jour, et 00:30 sur le lendemain, navigateur à New York', () => {
    renderCalendar([
      // 21:30Z = 23:30 le 11 juin à Paris (17:30 le 11 à New York).
      booking({ id: 'late', eventName: 'Soirée', startTime: '2026-06-11T21:30:00Z', endTime: '2026-06-11T22:30:00Z' }),
      // 22:30Z = 00:30 le 12 juin à Paris, mais 18:30 le 11 à New York.
      booking({ id: 'night', eventName: 'Nuit', startTime: '2026-06-11T22:30:00Z', endTime: '2026-06-11T23:30:00Z' }),
    ])

    expect(dayOf('Soirée')).toBe('2026-06-11')
    expect(dayOf('Nuit')).toBe('2026-06-12')
  })

  it('une heure de nuit (22h → 01h) reste sur son jour de début en vue mois', () => {
    renderCalendar([
      entry({ id: 'overnight', eventName: 'Veille', startTime: '2026-06-05T20:00:00Z', endTime: '2026-06-05T23:00:00Z' }),
    ])

    expect(screen.getAllByText('Veille')).toHaveLength(1)
    expect(dayOf('Veille')).toBe('2026-06-05')
  })
})

describe('HoursCalendar — rendu des blocs', () => {
  const items = [
    booking({ id: 'b1', eventName: 'Atelier', startTime: '2026-06-02T08:00:00Z', endTime: '2026-06-02T09:00:00Z' }),
    booking({ id: 'b2', eventName: 'Permanence', isAbsent: true, startTime: '2026-06-03T08:00:00Z', endTime: '2026-06-03T09:00:00Z' }),
    entry({ id: 'e1', startTime: '2026-06-04T08:00:00Z', endTime: '2026-06-04T09:00:00Z' }),
  ]

  it('couleur du type ; contour plein quand l’heure compte, créneau ou déclaration, neutre avec « Absent » ; heure de début en vue mois ; rôles', () => {
    renderCalendar([...items, entry({ id: 'e2', eventName: 'Kermesse', eventId: 'evt-2', startTime: '2026-06-05T12:30:00Z', endTime: '2026-06-05T13:30:00Z' })])

    const slot = screen.getByText('Atelier').closest('.fc-event') as HTMLElement
    const slotBlock = screen.getByText('Atelier').parentElement as HTMLElement
    expect(slotBlock).not.toHaveClass('border-dashed')
    expect(slotBlock.getAttribute('style')).toContain('--category: hsl(var(--category-blue))')
    expect(slot).toHaveAttribute('role', 'link')
    // 08:00Z = 10:00 à Paris (heure d'été), devant le titre.
    expect(slot).toHaveTextContent(/^A10:00Atelier$/)

    const absent = screen.getByText('Permanence').closest('.fc-event') as HTMLElement
    expect(within(absent).getByText('Absent')).toBeInTheDocument()
    expect(screen.getByText('Permanence').parentElement).toHaveClass('bg-muted/50', 'text-muted-foreground')
    expect(screen.getByText('Permanence').parentElement).not.toHaveClass('opacity-50')

    const declared = screen.getByText('Heure déclarée').closest('.fc-event') as HTMLElement
    expect(screen.getByText('Heure déclarée').parentElement).not.toHaveClass('border-dashed')
    expect(declared).toHaveAttribute('role', 'button')
    // Sans événement, le titre dit déjà l'origine : pas de « (heure déclarée) » répété.
    expect(declared.textContent?.match(/heure déclarée/gi)).toHaveLength(1)
    // Avec un événement, l'origine est dite aux technologies d'assistance.
    const named = screen.getByText('Kermesse').closest('.fc-event') as HTMLElement
    expect(named).toHaveTextContent('14:30Kermesse (heure déclarée)')
  })

  it.each(['calendar', 'week'] as const)('vue %s : « En attente » et « Refusée » sont écrits dans le bloc, une heure validée n’a pas de mention', (view) => {
    const at = { startTime: '2026-06-18T08:00:00Z', endTime: '2026-06-18T10:00:00Z' }
    renderCalendar([
      entry({ id: 'p', eventName: 'Montage', status: 'pending', ...at }),
      // Même période : une heure refusée et sa remplaçante se lisent toutes les deux.
      entry({ id: 'r', eventName: 'Rangement', status: 'rejected', ...at }),
      entry({ id: 'v', eventName: 'Accueil', startTime: '2026-06-17T08:00:00Z', endTime: '2026-06-17T09:00:00Z' }),
    ], TYPES, view)

    const block = (name: string) => screen.getByText(name).closest('.fc-event') as HTMLElement
    expect(within(block('Montage')).getByText('En attente')).toBeInTheDocument()
    expect(within(block('Rangement')).getByText('Refusée')).toBeInTheDocument()
    expect(block('Accueil')).not.toHaveTextContent(/En attente|Refusée/)
    // Le pointillé est réservé à l'attente.
    expect(['Montage', 'Rangement', 'Accueil'].map((name) => block(name).querySelector('.border-dashed') !== null)).toEqual([true, false, false])
  })

  it('vue semaine, heure de nuit : la mention reste sur la ligne du titre dans le court morceau du lendemain', () => {
    renderCalendar([
      // 23:00 → 00:30 à Paris : une heure le jeudi, trente minutes le vendredi.
      entry({ id: 'n', eventName: 'Veille', status: 'rejected', startTime: '2026-06-18T21:00:00Z', endTime: '2026-06-18T22:30:00Z' }),
    ], TYPES, 'week')

    const sameLine = screen.getAllByText('Veille').map((title) => title.parentElement?.contains(within(title.closest('.fc-event') as HTMLElement).getByText('Refusée')))
    expect(sameLine).toEqual([false, true])
  })

  it('deux types : pastille du type dans chaque bloc (jamais le nom), légende au-dessus', () => {
    renderCalendar(items)

    const legend = screen.getByRole('list', { name: "Légende des types d'heures" })
    expect(within(legend).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['AAssociatives', 'FFormation'])
    const block = screen.getByText('Atelier').closest('.fc-event') as HTMLElement
    expect(within(block).getByRole('img', { name: 'Associatives' })).toHaveTextContent('A')
    expect(block).not.toHaveTextContent('Associatives')
    const declared = screen.getByText('Heure déclarée').closest('.fc-event') as HTMLElement
    expect(within(declared).getByRole('img', { name: 'Formation' })).toBeInTheDocument()
  })

  it('un seul type : ni pastille ni légende (P2)', () => {
    renderCalendar(items, [TYPES[0]])

    expect(screen.queryByRole('list', { name: "Légende des types d'heures" })).not.toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Associatives' })).not.toBeInTheDocument()
  })

  it('un créneau mène à la page de son événement, au clavier aussi', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderCalendar(items)

    const slot = screen.getByText('Atelier').closest('.fc-event') as HTMLElement
    expect(slot).toHaveAttribute('tabindex', '0')
    slot.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByText('Page de l’événement')).toBeInTheDocument()
  })

  it('une heure déclarée ouvre sa modification, au clic et au clavier (Entrée, Espace), sans ouvrir de déclaration', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderCalendar(items)

    const declared = screen.getByText('Heure déclarée').closest('.fc-event') as HTMLElement
    expect(declared).toHaveAttribute('tabindex', '0')
    await user.click(declared)
    declared.focus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')

    expect(onEdit.mock.calls).toEqual([[items[2]], [items[2]], [items[2]]])
    expect(onDeclare).not.toHaveBeenCalled()
  })

  it('vue semaine : ouverte sur la semaine d’aujourd’hui, horaire du bloc au format « 10:00 → 11:00 »', () => {
    renderCalendar(
      [booking({ id: 'w1', eventName: 'Atelier', startTime: '2026-06-18T08:00:00Z', endTime: '2026-06-18T09:00:00Z' })],
      TYPES,
      'week',
    )

    const block = screen.getByText('Atelier').closest('.fc-event') as HTMLElement
    expect(block).toHaveTextContent('10:00 → 11:00')
    expect(document.querySelector('.fc-col-header-cell[data-date="2026-06-18"]')).not.toBeNull()
  })

  it('exercice qui ne contient pas aujourd’hui : ouvert sur son premier jour, rien avant', () => {
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'))
    renderCalendar([])

    expect(document.querySelector('td[data-date="2025-09-01"]')).not.toBeNull()
    expect(document.querySelector('.fc-prev-button')).toBeDisabled()
  })

  it('sans exercice : calendrier non borné, ouvert sur aujourd’hui', () => {
    renderCalendar(
      [booking({ id: 'old', eventName: 'Ancien', startTime: '2026-06-02T08:00:00Z', endTime: '2026-06-02T09:00:00Z' })],
      TYPES,
      'calendar',
      null,
    )

    expect(dayOf('Ancien')).toBe('2026-06-02')
    expect(document.querySelector('.fc-prev-button')).not.toBeDisabled()
  })
})

describe('HoursCalendar — « +N en plus »', () => {
  const busyDay = Array.from({ length: 5 }, (_, i) =>
    entry({ id: `e${i}`, comment: `Heure ${i}`, startTime: `2026-06-18T0${i + 4}:00:00Z`, endTime: `2026-06-18T0${i + 4}:30:00Z` }),
  )

  it('sous sm : ouvre la vue semaine sur ce jour (le panneau serait décalé par le défilement de la grille)', async () => {
    belowSm = true
    renderCalendar(busyDay)

    await userEvent.click(screen.getByText(/\+\d+ en plus/))

    expect(onViewChange).toHaveBeenCalledWith('week')
    expect(document.querySelector('.fc-timeGridWeek-view')).not.toBeNull()
    expect(document.querySelector('.fc-col-header-cell[data-date="2026-06-18"]')).not.toBeNull()
    expect(document.querySelector('.fc-more-popover')).toBeNull()
  })

  it('à partir de sm : ouvre le panneau du jour, la vue ne change pas', async () => {
    // Le panneau se place par rapport à son `offsetParent`, que jsdom ne calcule pas.
    const offsetParent = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body)
    renderCalendar(busyDay)

    await userEvent.click(screen.getByText(/\+\d+ en plus/))

    expect(onViewChange).not.toHaveBeenCalled()
    expect(document.querySelector('.fc-more-popover')).not.toBeNull()
    offsetParent.mockRestore()
  })
})

describe('HoursCalendar — bascule mois ↔ semaine, libellés FullCalendar', () => {
  const tree = (view: 'calendar' | 'week') => (
    <MemoryRouter initialEntries={['/me/heures']}>
      <Routes>
        <Route path="/me/heures" element={<HoursCalendar hourTypes={TYPES} items={[]} exercise={EXERCISE} view={view} onDeclare={onDeclare} onEdit={onEdit} onViewChange={onViewChange} />} />
      </Routes>
    </MemoryRouter>
  )

  it('la vue demandée par le bouton de vue (prop view) bascule la grille, dans les deux sens', async () => {
    const { rerender } = render(tree('calendar'))
    expect(document.querySelector('.fc-dayGridMonth-view')).not.toBeNull()

    rerender(tree('week'))
    await vi.waitFor(() => expect(document.querySelector('.fc-timeGridWeek-view')).not.toBeNull())
    expect(document.querySelector('.fc-dayGridMonth-view')).toBeNull()

    rerender(tree('calendar'))
    await vi.waitFor(() => expect(document.querySelector('.fc-dayGridMonth-view')).not.toBeNull())
    expect(document.querySelector('.fc-timeGridWeek-view')).toBeNull()
  })

  it('graduations de la vue semaine en « 09:00 », jamais « 09 h »', () => {
    render(tree('week'))
    const labels = [...document.querySelectorAll('.fc-timegrid-slot-label-cushion')].map((el) => el.textContent)
    expect(labels).toContain('09:00')
    expect(labels.some((text) => / h/.test(text ?? ''))).toBe(false)
  })
})

/**
 * Mise en page simulée : jsdom ne calcule aucune géométrie, et FullCalendar
 * (vrai, sans mock) trouve la case visée par ses coordonnées. Chaque case
 * reçoit un rectangle déduit de sa place dans la grille : colonnes de 100 px,
 * lignes de 100 px (mois) ou de 50 px par heure (semaine).
 */
function stubLayout() {
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect
  const rowIndex = (row: Element) => [...(row.parentElement?.children ?? [])].indexOf(row)
  const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('td.fc-daygrid-day')) {
      const row = this.parentElement as HTMLTableRowElement
      return rect((this as HTMLTableCellElement).cellIndex * 100, rowIndex(row) * 100, 100, 100)
    }
    if (this.matches('.fc-daygrid-body tr')) return rect(0, rowIndex(this) * 100, 700, 100)
    if (this.matches('td.fc-timegrid-col')) return rect(50 + ((this as HTMLTableCellElement).cellIndex - 1) * 100, 0, 100, 1200)
    if (this.matches('.fc-timegrid-slots tr')) return rect(0, rowIndex(this) * 50, 750, 50)
    return rect(0, 0, 2000, 3000)
  })
  // Tailles lues par FullCalendar pour décider que la mise en page est stable.
  for (const [prop, axis] of [['offsetWidth', 'width'], ['clientWidth', 'width'], ['offsetHeight', 'height'], ['clientHeight', 'height']] as const) {
    vi.spyOn(HTMLElement.prototype, prop, 'get').mockImplementation(function (this: HTMLElement) {
      return Math.round(this.getBoundingClientRect()[axis])
    })
  }
  return spy
}

/** Glisse de (x1, y1) à (x2, y2) dans la grille, comme une souris. */
function drag(target: Element, [x1, y1]: [number, number], [x2, y2]: [number, number]) {
  // Contrôle anti-modale de FullCalendar : le point visé appartient à la grille.
  // `elementFromPoint` n'existe pas sous jsdom : posé ici, retiré par `afterEach`.
  document.elementFromPoint = () => target
  const at = (x: number, y: number) => ({ button: 0, clientX: x, clientY: y, pageX: x, pageY: y })
  fireEvent.mouseDown(target, at(x1, y1))
  fireEvent.mouseMove(document, at(x2, y2))
  fireEvent.mouseUp(document, at(x2, y2))
  // FullCalendar termine le geste au tour suivant de la boucle (`setTimeout(…, 0)`).
  vi.advanceTimersByTime(1)
}

const dayCell = (day: string) => document.querySelector(`td.fc-daygrid-day[data-date="${day}"]`) as HTMLElement
const centerOf = (el: Element): [number, number] => {
  const r = el.getBoundingClientRect()
  return [r.left + r.width / 2, r.top + r.height / 2]
}

describe('HoursCalendar — déclaration au clic et au glissement (navigateur à New York, organisation à Paris)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(document, 'elementFromPoint')
  })

  it('vue mois : un jour passé ou aujourd’hui ouvre la déclaration de ce jour ; un jour futur ne réagit pas', () => {
    stubLayout()
    renderCalendar([])

    for (const day of ['2026-06-15', '2026-06-20', '2026-06-25']) {
      const cell = dayCell(day)
      drag(cell, centerOf(cell), centerOf(cell))
    }

    expect(onDeclare.mock.calls).toEqual([[{ day: '2026-06-15' }], [{ day: '2026-06-20' }]])
  })

  it.each(['calendar', 'week'] as const)(
    'vue %s : un clic sur une heure déclarée d’un jour passé ouvre sa modification, jamais la déclaration du jour',
    (view) => {
      const declared = entry({ id: 'e-19', startTime: '2026-06-19T08:00:00Z', endTime: '2026-06-19T10:00:00Z' })
      stubLayout()
      renderCalendar([declared], TYPES, view)
      const block = screen.getByText('Heure déclarée').closest('.fc-event') as HTMLElement
      const cell = view === 'calendar' ? dayCell('2026-06-19') : (document.querySelector('td.fc-timegrid-col[data-date="2026-06-19"]') as HTMLElement)
      const point: [number, number] = [centerOf(cell)[0], view === 'calendar' ? centerOf(cell)[1] : 10 * 50 + 10]
      drag(block, point, point)
      fireEvent.click(block)

      expect(onDeclare).not.toHaveBeenCalled()
      expect(onEdit.mock.calls).toEqual([[declared]])
    },
  )

  it('vue semaine, jour du passage à l’heure d’été : la plage glissée arrive en heure murale de Paris', () => {
    // Dimanche 29 mars 2026, 20:00 à Paris (14:00 à New York) : semaine du 23 au 29.
    vi.setSystemTime(new Date('2026-03-29T18:00:00Z'))
    stubLayout()
    renderCalendar([], TYPES, 'week')

    const sunday = document.querySelector('td.fc-timegrid-col[data-date="2026-03-29"]') as HTMLElement
    const [x] = centerOf(sunday)
    // Lignes de 50 px par heure : de 01:00 à la fin de la case 03:00.
    drag(sunday, [x, 1 * 50 + 10], [x, 3 * 50 + 10])

    expect(onDeclare).toHaveBeenCalledWith({ day: '2026-03-29', start: '01:00', end: '04:00' })
  })

  it('vue semaine : une plage qui passe minuit garde son jour de début, fin le lendemain', () => {
    stubLayout()
    renderCalendar([], TYPES, 'week')

    const friday = document.querySelector('td.fc-timegrid-col[data-date="2026-06-19"]') as HTMLElement
    const saturday = document.querySelector('td.fc-timegrid-col[data-date="2026-06-20"]') as HTMLElement
    drag(friday, [centerOf(friday)[0], 22 * 50 + 10], [centerOf(saturday)[0], 0 * 50 + 10])

    expect(onDeclare).toHaveBeenCalledWith({ day: '2026-06-19', start: '22:00', end: '01:00' })
  })

  it('vue semaine : un glissement sur un jour futur ne réagit pas ; un clic simple ouvre une heure, une seule fois', () => {
    stubLayout()
    renderCalendar([], TYPES, 'week')

    const sunday = document.querySelector('td.fc-timegrid-col[data-date="2026-06-21"]') as HTMLElement
    drag(sunday, [centerOf(sunday)[0], 9 * 50 + 10], [centerOf(sunday)[0], 11 * 50 + 10])
    expect(onDeclare).not.toHaveBeenCalled()

    const friday = document.querySelector('td.fc-timegrid-col[data-date="2026-06-19"]') as HTMLElement
    const point: [number, number] = [centerOf(friday)[0], 14 * 50 + 10]
    drag(friday, point, point)
    expect(onDeclare.mock.calls).toEqual([[{ day: '2026-06-19', start: '14:00', end: '15:00' }]])
  })

  it('vue semaine : une plage de plus de 24 h ne réagit pas', () => {
    stubLayout()
    renderCalendar([], TYPES, 'week')

    const thursday = document.querySelector('td.fc-timegrid-col[data-date="2026-06-18"]') as HTMLElement
    const friday = document.querySelector('td.fc-timegrid-col[data-date="2026-06-19"]') as HTMLElement
    drag(thursday, [centerOf(thursday)[0], 10 * 50 + 10], [centerOf(friday)[0], 12 * 50 + 10])

    expect(onDeclare).not.toHaveBeenCalled()
  })
})
