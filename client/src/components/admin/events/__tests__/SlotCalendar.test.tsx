import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { SlotCalendar } from '../SlotCalendar'
import type { HookError } from '../hooks/useEventSlots'
import type { Slot } from '@/types/slot'
import type * as OrgTime from '@/lib/orgTime'
import { openFeedback } from '@/components/feedback/feedbackLauncher'

vi.mock('@/components/feedback/feedbackLauncher', () => ({ openFeedback: vi.fn() }))

// Type for useEventSlots mock
type MockUseEventSlotsReturn = {
  events: Array<{
    id: string
    title: string
    start: string
    end: string
    extendedProps: {
      capacity: number
      currentBookings: number
      availablePlaces: number
      status: 'available' | 'partial' | 'full'
    }
    classNames: string[]
  }>
  isLoading: boolean
  error: HookError
  refetch: ReturnType<typeof vi.fn>
}

// Mock slots pour les tests
const mockSlots: Slot[] = [
  {
    id: 'slot-1',
    eventId: 'event-1',
    startTime: '2026-01-26T09:00:00.000Z',
    endTime: '2026-01-26T10:00:00.000Z',
    capacity: 5,
    currentBookings: 0,
    createdAt: '2026-01-26T00:00:00.000Z',
    updatedAt: '2026-01-26T00:00:00.000Z',
    cancelledAt: null,
    cancellationReason: null,
    hourTypeId: null,
  },
  {
    id: 'slot-2',
    eventId: 'event-1',
    startTime: '2026-01-26T10:00:00.000Z',
    endTime: '2026-01-26T11:00:00.000Z',
    capacity: 3,
    currentBookings: 2,
    createdAt: '2026-01-26T00:00:00.000Z',
    updatedAt: '2026-01-26T00:00:00.000Z',
    cancelledAt: null,
    cancellationReason: null,
    hourTypeId: null,
  },
]

// Mock useEventSlots hook
vi.mock('@/components/admin/events/hooks/useEventSlots', () => ({
  useEventSlots: vi.fn()
}))

// Mock useAdminSlots hook (Story 12.3)
vi.mock('@/hooks/useAdminSlots', () => ({
  useAdminSlots: vi.fn(() => ({
    createSlot: vi.fn(),
    createSlotAsync: vi.fn(),
    isCreating: false,
    updateSlot: vi.fn(),
    isUpdating: false,
    deleteSlot: vi.fn(),
    deleteSlotAsync: vi.fn(),
    isDeleting: false,
    slots: mockSlots,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  })),
}))

// Avertissement d'heures du dialogue de suppression : testé dans SlotDeleteDialog.test.
vi.mock('@/hooks/useHours', () => ({
  useHoursImpact: () => ({ impact: undefined, isChecking: false, isError: false }),
}))

// Mock SlotEditDialog pour les tests : affiche le jour et les heures de
// l'organisation des bornes reçues, comme le vrai formulaire (AD-6).
vi.mock('@/components/admin/SlotEditDialog', async () => {
  const { orgDayTimeOf } = await vi.importActual<typeof OrgTime>('@/lib/orgTime')
  return {
  SlotEditDialog: ({ slot, open, onOpenChange }: { slot: Slot; open: boolean; onOpenChange: (open: boolean) => void }) => {
    if (!open) return null

    const { day: datePart, time: startPart } = orgDayTimeOf(slot.startTime)
    const { time: endPart } = orgDayTimeOf(slot.endTime)

    // Détecter le mode (création ou édition)
    const isEditMode = slot.id !== 'new'

    return (
      <div data-testid="slot-edit-dialog">
        <h3>{isEditMode ? 'Modifier le créneau' : 'Nouveau créneau'}</h3>
        <label>
          Date *
          <input
            id="edit-date"
            type="date"
            defaultValue={datePart}
            data-testid="date-input"
          />
        </label>
        <label>
          Heure de début *
          <input
            id="edit-startTime"
            type="time"
            defaultValue={startPart}
            data-testid="start-time-input"
          />
        </label>
        <label>
          Heure de fin *
          <input
            id="edit-endTime"
            type="time"
            defaultValue={endPart}
            data-testid="end-time-input"
          />
        </label>
        <label>
          Capacité (nombre de participants) *
          <input
            id="edit-capacity"
            type="number"
            min="1"
            max="100"
            defaultValue={slot.capacity}
            data-testid="capacity-input"
          />
        </label>
        {isEditMode && <button data-testid="delete-button">Supprimer</button>}
        <button onClick={() => onOpenChange(false)}>Fermer</button>
        <button type="submit">{isEditMode ? 'Enregistrer' : 'Créer'}</button>
      </div>
    )
  }
  }
})

import { useEventSlots } from '@/components/admin/events/hooks/useEventSlots'
import { useAdminSlots as mockUseAdminSlots } from '@/hooks/useAdminSlots'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

const mockUseEventSlots = useEventSlots as unknown as ReturnType<typeof vi.fn> & { mockReturnValue: (v: MockUseEventSlotsReturn) => void }

/**
 * Bascule sur l'onglet « Mois » (vue par défaut = Semaine) et attend le rendu de
 * la grille mensuelle. Les sélecteurs daygrid (.fc-daygrid-day*, [role="gridcell"]
 * [data-date]) n'existent qu'en vue Mois ; FullCalendar les rend après le
 * changeView déclenché par le clic d'onglet (.fc-daygrid-day-number n'est pas
 * fiable après une bascule en jsdom → on attend la cellule jour).
 */
async function switchToMonthView() {
  fireEvent.click(screen.getByRole('tab', { name: 'Mois' }))
  await waitFor(() => {
    expect(document.querySelectorAll('[role="gridcell"][data-date]').length).toBeGreaterThan(0)
  })
}

describe('SlotCalendar', () => {
  const mockEvents = [
    {
      id: 'slot-1',
      title: '09:00 - 10:00 (5 places)',
      // Heures murales de l'organisation (contrat CalendarEvent, AD-5).
      start: '2026-01-26T10:00:00',
      end: '2026-01-26T11:00:00',
      extendedProps: {
        capacity: 5,
        currentBookings: 0,
        availablePlaces: 5,
        status: 'available' as const
      },
      classNames: ['bg-slotAvailable', 'border-slotAvailable', 'text-slotAvailable-foreground']
    },
    {
      id: 'slot-2',
      title: '10:00 - 11:00 (5 places)',
      start: '2026-01-26T11:00:00',
      end: '2026-01-26T12:00:00',
      extendedProps: {
        capacity: 5,
        currentBookings: 3,
        availablePlaces: 2,
        status: 'partial' as const
      },
      classNames: ['bg-slotPartial', 'border-slotPartial', 'text-slotPartial-foreground']
    }
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    // La vue par défaut est désormais « Semaine » (timeGridWeek), qui n'affiche que
    // la semaine courante. Les créneaux mock sont datés lundi 2026-01-26 ; on fige
    // donc « aujourd'hui » sur ce jour pour qu'ils soient rendus dans le DOM.
    // On ne simule QUE Date (pas setTimeout/rAF) afin de préserver le setTimeout
    // réel utilisé par certains tests et le requestAnimationFrame de FullCalendar.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-26T12:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('Basic rendering', () => {
    it('should display events on the calendar', () => {
      mockUseEventSlots.mockReturnValue({
        events: mockEvents,
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      const { container } = render(<SlotCalendar eventId="event-1" />)

      const events = container.querySelectorAll('.fc-event')
      expect(events.length).toBeGreaterThan(0)
    })

    it('affiche le badge compteur (info/bleu) à côté du titre « Créneaux »', () => {
      mockUseEventSlots.mockReturnValue({
        events: [],
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      render(<SlotCalendar eventId="event-1" />)

      expect(document.querySelector('span.bg-blue-100')?.textContent).toBe('2')
    })

    it('mention « Heures de … » (FR86) dans la ligne de titre, absente quand les décalages coïncident', () => {
      mockUseEventSlots.mockReturnValue({ events: [], isLoading: false, error: null, refetch: vi.fn() })
      const { unmount } = render(<SlotCalendar eventId="event-1" />)
      // Même ligne que le titre : commune aux vues calendrier et Liste.
      expect(screen.getByRole('heading', { name: 'Créneaux' }).parentElement).toContainElement(
        screen.getByText('Heures de Paris'),
      )
      unmount()

      setOrgTimezone('America/Toronto')
      try {
        render(<SlotCalendar eventId="event-1" />)
        expect(screen.queryByText(/^Heures de/)).not.toBeInTheDocument()
      } finally {
        setOrgTimezone('Europe/Paris')
      }
    })
  })

  describe('Loading state', () => {
    it('should show loading skeleton when isLoading is true', () => {
      mockUseEventSlots.mockReturnValue({
        events: [],
        isLoading: true,
        error: null,
        refetch: vi.fn()
      })

      const { container } = render(<SlotCalendar eventId="event-1" />)

      const skeleton = container.querySelector('.animate-pulse')
      expect(skeleton).toBeInTheDocument()
      expect(container.querySelector('.fc')).not.toBeInTheDocument()
    })
  })

  describe('Error state', () => {
    it("affiche le message de repli et jamais le message brut quand l'erreur est une chaîne", () => {
      const rawMessage = 'Erreur lors du chargement des créneaux'
      mockUseEventSlots.mockReturnValue({
        events: [],
        isLoading: false,
        error: rawMessage,
        refetch: vi.fn()
      })

      render(<SlotCalendar eventId="event-1" />)

      expect(screen.getByRole('heading', { name: /Erreur/i })).toBeInTheDocument()
      expect(
        screen.getByText("Les créneaux n'ont pas pu être chargés. Rafraîchissez la page pour réessayer.")
      ).toBeInTheDocument()
      expect(screen.queryByText(rawMessage)).not.toBeInTheDocument()

      // Signalement ouvert sur « Quelque chose ne marche pas ».
      fireEvent.click(screen.getByRole('button', { name: 'Signaler ce problème' }))
      expect(openFeedback).toHaveBeenCalledWith({ type: 'bug' })
    })

    it("affiche le message de repli et jamais le texte technique, quelle que soit la forme de l'erreur reçue", () => {
      const fallback = "Les créneaux n'ont pas pu être chargés. Rafraîchissez la page pour réessayer."
      const cases: Array<{ error: HookError; technical: string }> = [
        { error: new Error('Network error'), technical: 'Network error' },
        { error: { message: 'Erreur interne inconnue', code: 'SOME_UNKNOWN' } as unknown as HookError, technical: 'Erreur interne inconnue' }
      ]

      for (const { error, technical } of cases) {
        mockUseEventSlots.mockReturnValue({
          events: [],
          isLoading: false,
          error,
          refetch: vi.fn()
        })

        const { unmount } = render(<SlotCalendar eventId="event-1" />)

        expect(screen.getByRole('heading', { name: /Erreur/i })).toBeInTheDocument()
        expect(screen.getByText(fallback)).toBeInTheDocument()
        expect(screen.queryByText(technical, { exact: false })).not.toBeInTheDocument()

        unmount()
      }
    })
  })

  describe('FullCalendar configuration', () => {
    it('should use timeGridWeek as initial view', () => {
      mockUseEventSlots.mockReturnValue({
        events: mockEvents,
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      const { container } = render(<SlotCalendar eventId="event-1" />)

      const weekView = container.querySelector('.fc-timeGridWeek-view')
      expect(weekView).toBeInTheDocument()
    })

    it('should render the FullCalendar toolbar', () => {
      mockUseEventSlots.mockReturnValue({
        events: mockEvents,
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      const { container } = render(<SlotCalendar eventId="event-1" />)

      const toolbar = container.querySelector('.fc-toolbar')
      expect(toolbar).toBeInTheDocument()
    })
  })

  describe('Story 12.3: Créer créneau via bouton', () => {
    it('uses the organisation’s today as default day, not the browser’s', () => {
      // 03h30Z le 12 juin : 05h30 le 12 à Paris, 23h30 le 11 à New York (process).
      vi.setSystemTime(new Date('2026-06-12T03:30:00.000Z'))
      mockUseEventSlots.mockReturnValue({
        events: mockEvents,
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      render(<SlotCalendar eventId="event-1" />)

      const createButton = screen.getByRole('button', { name: /créer un créneau/i })
      fireEvent.click(createButton)

      const dateInput = screen.getByTestId('date-input') as HTMLInputElement
      expect(dateInput.value).toBe('2026-06-12')
    })

    // AD-6 (story 28.6) : la cellule désigne un jour de l'organisation, lu sur
    // son marqueur `data-date`. Avant, `new Date(data-date)` puis `setHours(9)`
    // local pré-remplissait la veille sous un navigateur à l'ouest d'UTC.
    async function openCreateFromCell(dataDate: string, open: (cell: HTMLElement) => void) {
      mockUseEventSlots.mockReturnValue({ events: mockEvents, isLoading: false, error: null, refetch: vi.fn() })
      render(<SlotCalendar eventId="event-1" />)
      await switchToMonthView()
      const cell = document.querySelector<HTMLElement>(`[role="gridcell"][data-date="${dataDate}"]`)!
      // Handlers et tabindex posés dans un requestAnimationFrame après datesSet.
      await waitFor(() => expect(cell).toHaveAttribute('tabindex', '0'))
      open(cell)
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Créer un nouveau créneau' }))
    }

    it.each([
      ['clic droit', (cell: HTMLElement) => fireEvent.contextMenu(cell)],
      ['clavier (Maj+F10)', (cell: HTMLElement) => fireEvent.keyDown(cell, { key: 'F10', shiftKey: true })],
    ])('création rapide par %s : 09h00 → 10h00 du jour de la cellule, à l’organisation', async (_label, open) => {
      await openCreateFromCell('2026-01-28', open)

      expect((screen.getByTestId('date-input') as HTMLInputElement).value).toBe('2026-01-28')
      expect((screen.getByTestId('start-time-input') as HTMLInputElement).value).toBe('09:00')
      expect((screen.getByTestId('end-time-input') as HTMLInputElement).value).toBe('10:00')
    })

    it('should close dialog when onOpenChange is called with false', () => {
      mockUseEventSlots.mockReturnValue({
        events: mockEvents,
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      render(<SlotCalendar eventId="event-1" />)

      const createButton = screen.getByRole('button', { name: /créer un créneau/i })
      fireEvent.click(createButton)

      expect(screen.getByText('Nouveau créneau')).toBeInTheDocument()

      const cancelButton = screen.getByRole('button', { name: /Fermer/i })
      fireEvent.click(cancelButton)

      expect(screen.queryByText('Nouveau créneau')).not.toBeInTheDocument()
    })
  })

  describe('Story 13.2: Création Rapide via Menu Contextuel (Clic-Droit)', () => {
    // Heures de Paris (UTC+2 en août) : le début proposé n'est jamais passé.
    it.each([
      ['07:00', '2026-08-10T05:00:00Z', ['2026-08-10', '09:00', '10:00']],
      ['14:20', '2026-08-10T12:20:00Z', ['2026-08-10', '15:00', '16:00']],
      ['22:10', '2026-08-10T20:10:00Z', ['2026-08-10', '23:00', '00:00']],
      ['23:30', '2026-08-10T21:30:00Z', ['2026-08-11', '09:00', '10:00']],
    ])('à %s, propose la prochaine heure à venir, capacité 1', (_label, now, expected) => {
      vi.setSystemTime(new Date(now))
      mockUseEventSlots.mockReturnValue({
        events: mockEvents,
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      render(<SlotCalendar eventId="event-1" />)
      fireEvent.click(screen.getByRole('button', { name: /créer un créneau/i }))

      const valueOf = (testId: string) => (screen.getByTestId(testId) as HTMLInputElement).value
      expect([valueOf('date-input'), valueOf('start-time-input'), valueOf('end-time-input')]).toEqual(expected)
      expect(valueOf('capacity-input')).toBe('1')
    })

  })

  describe('Context Menu Across Views', () => {
    it('should attach context menu handlers in month view', async () => {
      mockUseEventSlots.mockReturnValue({
        events: mockEvents,
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      render(<SlotCalendar eventId="test-event-1" />)

      // Wait for calendar to render
      await new Promise(resolve => setTimeout(resolve, 100))

      await switchToMonthView()
      const dateCells = document.querySelectorAll('[role="gridcell"][data-date]')

      // Verify cells have context menu handler property attached
      const firstCell = dateCells[0] as HTMLElement
      expect(firstCell).toBeInTheDocument()

      // The handler is attached as a property on the element
      const hasContextMenuHandler = '_contextMenuHandler' in firstCell
      expect(hasContextMenuHandler).toBe(true)
    })

    it('should attach context menu handlers in week view (timeGrid)', async () => {
      mockUseEventSlots.mockReturnValue({
        events: mockEvents,
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      render(<SlotCalendar eventId="test-event-1" />)

      // Wait for calendar to render
      await waitFor(() => {
        expect(screen.getByText(/créneaux/i)).toBeInTheDocument()
      })

      // La vue par défaut est désormais « Semaine » (timeGridWeek) : la grille
      // horaire se rend directement, sans bascule d'onglet. .fc-timegrid-view
      // n'est pas fiable en jsdom → on attend la classe stable des lanes.
      await waitFor(() => {
        expect(document.querySelectorAll('.fc-timegrid-slot-lane').length).toBeGreaterThan(0)
      })

      // Verify slot lanes exist (they should exist even if empty)
      const slotLanes = document.querySelectorAll('.fc-timegrid-slot-lane')
      expect(slotLanes.length).toBeGreaterThan(0)

      // Le composant attache un handler contextmenu DÉLÉGUÉ sur .fc-timegrid-body
      // (pas de tabindex sur les lanes en vue Semaine — cf. datesSet). Le marqueur
      // est posé dans un requestAnimationFrame → on attend.
      await waitFor(() => {
        const timeGridBody = document.querySelector('.fc-timegrid-body')
        expect(timeGridBody?.getAttribute('data-timegrid-handler')).toBe('true')
      })
    })
  })

  describe('Week View Compact Styling', () => {
    // D2 (plan 2026-06-11) : slotDuration '01:00:00' → une ligne par heure.
    // Mesurable en jsdom via le nombre de lanes (le layout pixel ne l'est pas) :
    // 24h (slotMinTime 00:00 → slotMaxTime 24:00) / 1h = 24 lanes (vs 48 en 30 min).
    it('rend une ligne par heure en vue Semaine (slotDuration 1h → 24 lanes)', async () => {
      mockUseEventSlots.mockReturnValue({
        events: mockEvents,
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      render(<SlotCalendar eventId="test-event-1" />)

      await new Promise(resolve => setTimeout(resolve, 100))

      // La vue « Semaine » (vue par défaut) est désormais sélectionnée via le Tabs
      // externe (libellé FR en dur, fiable même sans i18n initialisé en test).
      fireEvent.click(screen.getByRole('tab', { name: 'Semaine' }))

      // La grille horaire se rend après le changement de vue : on attend les lanes
      // (FullCalendar n'expose pas de classe .fc-timegrid-view fiable en jsdom).
      await waitFor(() => {
        expect(document.querySelectorAll('.fc-timegrid-slot-lane').length).toBeGreaterThan(0)
      })

      const slotLanes = document.querySelectorAll('.fc-timegrid-slot-lane')
      expect(slotLanes.length).toBe(24)
    })
  })

  // Ce bloc est placé EN DERNIER : il surcharge le retour de useAdminSlots via
  // mockReturnValue (qui persiste à travers clearAllMocks), donc aucun test situé
  // après ne doit en dépendre. Il pilote sa propre horloge avec vi.setSystemTime
  // (les fake timers sont déjà actifs via le beforeEach global).
  describe('initialDate : ouverture sur le mois du 1er créneau à venir', () => {
    // Retour admin-slots complet (miroir du mock global) avec slots paramétrables.
    const adminSlotsReturn = (slots: Slot[]) => ({
      createSlot: vi.fn(),
      createSlotAsync: vi.fn(),
      isCreating: false,
      updateSlot: vi.fn(),
      isUpdating: false,
      deleteSlot: vi.fn(),
      deleteSlotAsync: vi.fn(),
      isDeleting: false,
      slots,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    })

    const makeSlot = (start: string, end: string): Slot => ({
      id: `slot-${start}`,
      eventId: 'event-1',
      startTime: start,
      endTime: end,
      capacity: 5,
      currentBookings: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      cancelledAt: null,
      cancellationReason: null,
      hourTypeId: null,
    })

    // Assertion robuste en jsdom : on s'appuie sur les cellules [data-date] de la
    // grille mensuelle (le titre FullCalendar utilise innerText, mal rendu en jsdom).
    it('ouvre sur le mois du 1er créneau futur quand il est dans un autre mois', async () => {
      // Aujourd'hui = mai 2026 ; unique créneau futur en août 2026.
      vi.setSystemTime(new Date('2026-05-15T12:00:00.000Z'))
      ;(mockUseAdminSlots as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
        adminSlotsReturn([makeSlot('2026-08-10T09:00:00.000Z', '2026-08-10T10:00:00.000Z')])
      )
      mockUseEventSlots.mockReturnValue({
        events: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      })

      const { container } = render(<SlotCalendar eventId="event-1" />)

      await switchToMonthView()
      // La grille affiche bien août 2026 (cellule du créneau présente)…
      expect(container.querySelector('[data-date="2026-08-10"]')).toBeInTheDocument()
      // …et pas le mois courant (mai).
      expect(container.querySelector('[data-date="2026-05-15"]')).not.toBeInTheDocument()
    })

    it('retombe sur le mois courant quand aucun créneau futur (tous passés)', async () => {
      // Aujourd'hui = mai 2026 ; seul créneau en mars 2026 (passé) → fallback aujourd'hui.
      vi.setSystemTime(new Date('2026-05-15T12:00:00.000Z'))
      ;(mockUseAdminSlots as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
        adminSlotsReturn([makeSlot('2026-03-10T09:00:00.000Z', '2026-03-10T10:00:00.000Z')])
      )
      mockUseEventSlots.mockReturnValue({
        events: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      })

      const { container } = render(<SlotCalendar eventId="event-1" />)

      await switchToMonthView()
      // Mois courant (mai 2026) affiché…
      expect(container.querySelector('[data-date="2026-05-15"]')).toBeInTheDocument()
      // …et pas le mois du créneau passé (mars).
      expect(container.querySelector('[data-date="2026-03-10"]')).not.toBeInTheDocument()
    })

    // AD-5 (story 28.4) : vrai FullCalendar ET vrai useEventSlots, process en
    // America/New_York, organisation en Europe/Paris (6 h d'écart).
    describe("fuseau de l'organisation (AD-5)", () => {
      const wireRealEventSlots = async () => {
        const actual = await vi.importActual<{ useEventSlots: typeof useEventSlots }>(
          '@/components/admin/events/hooks/useEventSlots'
        )
        mockUseEventSlots.mockImplementation(actual.useEventSlots)
      }

      it("ouvre sur le mois, le jour et la colonne de l'organisation, « aujourd'hui » compris", async () => {
        // 30 juin 22:10Z = 1er juillet 00h10 à Paris, 30 juin 18h10 à New York.
        vi.setSystemTime(new Date('2026-06-30T22:10:00.000Z'))
        // 22:30Z → 23:00Z = 1er juillet 00h30 → 01h00 à Paris (30 juin au navigateur).
        ;(mockUseAdminSlots as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
          adminSlotsReturn([makeSlot('2026-06-30T22:30:00.000Z', '2026-06-30T23:00:00.000Z')])
        )
        await wireRealEventSlots()

        const { container } = render(<SlotCalendar eventId="event-1" />)

        // Vue Semaine : en-tête « mer. 1 » et créneau dans la colonne du 1er juillet.
        await waitFor(() => expect(container.querySelector('th[data-date="2026-07-01"]')).not.toBeNull())
        const header = container.querySelector('th[data-date="2026-07-01"]')
        expect(header?.querySelector('.tp-week-weekday')?.textContent).toBe('mer.')
        expect(header?.querySelector('.tp-week-daynum')?.textContent).toBe('1')
        expect(container.querySelector('td.fc-timegrid-col[data-date="2026-07-01"] .fc-event')).not.toBeNull()
        expect(container.querySelector('td.fc-timegrid-col[data-date="2026-06-30"] .fc-event')).toBeNull()

        // Vue Mois : juillet (le 1er n'est pas un jour hors mois), « aujourd'hui » =
        // 1er juillet, libellé accessible lu depuis data-date.
        await switchToMonthView()
        const july1 = container.querySelector('td[data-date="2026-07-01"]')
        expect(july1).not.toHaveClass('fc-day-other')
        expect(july1).toHaveClass('fc-day-today')
        expect(container.querySelector('td[data-date="2026-06-30"]')).not.toHaveClass('fc-day-today')
        await waitFor(() => expect(july1).toHaveAttribute('aria-label', '1er juillet 2026'))
      })

      it("23h30 → 00h30 : bandeau « Journée » à partir du jour de l'organisation, pas dans la grille horaire", async () => {
        vi.setSystemTime(new Date('2026-07-06T10:00:00.000Z'))
        // Mardi 7 juillet 23h30 → mercredi 8 00h30 à Paris ; 17h30 → 18h30 le 7 à New York.
        ;(mockUseAdminSlots as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
          adminSlotsReturn([makeSlot('2026-07-07T21:30:00.000Z', '2026-07-07T22:30:00.000Z')])
        )
        await wireRealEventSlots()

        const { container } = render(<SlotCalendar eventId="event-1" />)

        await waitFor(() => expect(container.querySelector('.fc-daygrid-body td[data-date="2026-07-07"] .fc-event')).not.toBeNull())
        expect(container.querySelector('.fc-timegrid-col .fc-event')).toBeNull()
      })
    })
  })
})
