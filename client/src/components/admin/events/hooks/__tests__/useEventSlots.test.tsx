import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useEventSlots } from '../useEventSlots'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Slot } from '@/types/slot'

// Type for useAdminSlots mock
type MockUseAdminSlotsReturn = {
  slots: Slot[]
  isLoading: boolean
  error: string | null
  refetch: ReturnType<typeof vi.fn>
}

// Mock useAdminSlots hook
vi.mock('@/hooks/useAdminSlots', () => ({
  useAdminSlots: vi.fn()
}))

import { useAdminSlots } from '@/hooks/useAdminSlots'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts), organisation posée en
// Europe/Paris : chaque heure murale ou jour attendu diffère de ce que donnerait
// une lecture dans le fuseau du process.
setOrgTimezone('Europe/Paris')

const mockUseAdminSlots = useAdminSlots as unknown as ReturnType<typeof vi.fn> & { mockReturnValue: (v: MockUseAdminSlotsReturn) => void }

describe('useEventSlots', () => {
  const mockSlots: Slot[] = [
    {
      id: 'slot-1',
      eventId: 'event-1',
      startTime: '2026-01-26T09:00:00.000Z',
      endTime: '2026-01-26T10:00:00.000Z',
      capacity: 5,
      currentBookings: 0,
      availablePlaces: 5,
      createdAt: '2026-01-20T10:00:00.000Z',
      updatedAt: '2026-01-20T10:00:00.000Z',
      cancelledAt: null,
      cancellationReason: null,
      hourTypeId: null,
    },
    {
      id: 'slot-2',
      eventId: 'event-1',
      startTime: '2026-01-26T10:00:00.000Z',
      endTime: '2026-01-26T11:00:00.000Z',
      capacity: 5,
      currentBookings: 3,
      availablePlaces: 2,
      createdAt: '2026-01-20T10:00:00.000Z',
      updatedAt: '2026-01-20T10:00:00.000Z',
      cancelledAt: null,
      cancellationReason: null,
      hourTypeId: null,
    },
    {
      id: 'slot-3',
      eventId: 'event-1',
      startTime: '2026-01-26T11:00:00.000Z',
      endTime: '2026-01-26T12:00:00.000Z',
      capacity: 5,
      currentBookings: 5,
      availablePlaces: 0,
      createdAt: '2026-01-20T10:00:00.000Z',
      updatedAt: '2026-01-20T10:00:00.000Z',
      cancelledAt: null,
      cancellationReason: null,
      hourTypeId: null,
    }
  ]

  const createWrapper = () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false }
      }
    })
    return ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('Slot → CalendarEvent transformation', () => {
    it('should transform slots to FullCalendar event format', () => {
      mockUseAdminSlots.mockReturnValue({
        slots: mockSlots,
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      const { result } = renderHook(() => useEventSlots('event-1'), {
        wrapper: createWrapper()
      })

      expect(result.current.events).toHaveLength(3)

      const firstEvent = result.current.events[0]
      expect(firstEvent.id).toBe('slot-1')
      // Heures murales de l'organisation sans décalage (AD-5) : 09:00Z = 10h00 à Paris.
      expect(firstEvent.start).toBe('2026-01-26T10:00:00')
      expect(firstEvent.end).toBe('2026-01-26T11:00:00')
      expect(firstEvent.extendedProps).toBeDefined()
      expect(firstEvent.extendedProps.capacity).toBe(5)
      expect(firstEvent.extendedProps.currentBookings).toBe(0)
      expect(firstEvent.extendedProps.availablePlaces).toBe(5)
    })

    it('should format event title with French time range and booking count', () => {
      mockUseAdminSlots.mockReturnValue({
        slots: mockSlots,
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      const { result } = renderHook(() => useEventSlots('event-1'), {
        wrapper: createWrapper()
      })

      const titles = result.current.events.map(e => e.title)

      // Expected format: "HH:MM → HH:MM | X/Y" (24h HH:MM + arrow)
      expect(titles[0]).toMatch(/\d{2}:\d{2} → \d{2}:\d{2} \| 0\/5/)
      // Check that times are present (may vary by timezone)
      expect(titles[0]).toMatch(/\d{2}:\d{2}/)
    })

    it.each([
      ['available', 0, 'slotAvailable'],
      ['partial', 1, 'slotPartial'],
      ['full', 2, 'slotFull'],
    ])('should set status to "%s" and use the matching theme CSS variables', (status, slotIndex, token) => {
      mockUseAdminSlots.mockReturnValue({
        slots: [mockSlots[slotIndex]],
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      const { result } = renderHook(() => useEventSlots('event-1'), {
        wrapper: createWrapper()
      })

      const event = result.current.events[0]
      expect(event.extendedProps.status).toBe(status)
      expect(event.classNames).toContain(`bg-${token}`)
      expect(event.classNames).toContain(`border-${token}`)
      expect(event.classNames).toContain(`text-${token}-foreground`)
    })
  })

  describe('Créneaux multi-jours (Story 1.2)', () => {
    it('un créneau multi-jours produit allDay:true + classe fc-event--multiday', () => {
      const multiDay: Slot = {
        id: 'slot-md',
        eventId: 'event-1',
        startTime: '2026-03-15T09:00:00.000Z',
        endTime: '2026-03-17T17:00:00.000Z', // +2 jours calendaires (robuste TZ)
        capacity: 5,
        currentBookings: 0,
        availablePlaces: 5,
        createdAt: '2026-01-20T10:00:00.000Z',
        updatedAt: '2026-01-20T10:00:00.000Z',
        cancelledAt: null,
        cancellationReason: null,
        hourTypeId: null,
      }
      mockUseAdminSlots.mockReturnValue({
        slots: [multiDay],
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      const { result } = renderHook(() => useEventSlots('event-1'), {
        wrapper: createWrapper()
      })

      const event = result.current.events[0]
      expect(event.allDay).toBe(true)
      expect(event.classNames).toContain('fc-event--multiday')
      // M1 — fin EXCLUSIVE en jour de l'organisation, pas l'ISO brut : FC
      // couvrirait sinon un jour de moins (le dernier). cf. getAllDayExclusiveEnd.
      expect(event.start).toBe('2026-03-15T10:00:00')
      expect(event.end).toBe('2026-03-18')
      // M3 — libellé COMPACT (« d MMM HHhmm → d MMM HHhmm ») + occupation. La
      // flèche prouve l'usage de formatSlotRangeCompact (forme longue « du … au … »
      // réservée au tooltip, non contraint en largeur).
      expect(event.extendedProps.multiDayLabel).toContain('→')
      expect(event.extendedProps.multiDayLabel).not.toMatch(/\bdu .+ au /)
      expect(event.extendedProps.multiDayLabel).toContain('0/5')
    })

    it('un créneau mono-jour reste allDay:false sans classe fc-event--multiday (FR12)', () => {
      mockUseAdminSlots.mockReturnValue({
        slots: [mockSlots[0]], // 09:00 → 10:00 même jour
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      const { result } = renderHook(() => useEventSlots('event-1'), {
        wrapper: createWrapper()
      })

      const event = result.current.events[0]
      expect(event.allDay).toBe(false)
      expect(event.classNames).not.toContain('fc-event--multiday')
      // M1 — mono-jour : fin = heure murale de l'organisation (event timed, pas all-day).
      expect(event.end).toBe('2026-01-26T11:00:00')
      // M3 — pas de libellé multi-jours : la barre mono-jour utilise `title`.
      expect(event.extendedProps.multiDayLabel).toBeUndefined()
    })

    it(
      "allDay suit le jour de l'organisation (piège UTC hiver) : 23h30→00h30 à Paris → true",
      () => {
        // Paris CET : 22:30Z = 15 mars 23h30 ; 23:30Z = 16 mars 00h30. Même jour
        // UTC et à New York (process, le 15) mais jours de l'organisation différents.
        const utcTrap: Slot = {
          id: 'slot-utc-trap',
          eventId: 'event-1',
          startTime: '2026-03-15T22:30:00.000Z',
          endTime: '2026-03-15T23:30:00.000Z',
          capacity: 5,
          currentBookings: 0,
          availablePlaces: 5,
          createdAt: '2026-01-20T10:00:00.000Z',
          updatedAt: '2026-01-20T10:00:00.000Z',
          cancelledAt: null,
          cancellationReason: null,
          hourTypeId: null,
        }
        mockUseAdminSlots.mockReturnValue({
          slots: [utcTrap],
          isLoading: false,
          error: null,
          refetch: vi.fn()
        })

        const { result } = renderHook(() => useEventSlots('event-1'), {
          wrapper: createWrapper()
        })

        const event = result.current.events[0]
        expect(event.allDay).toBe(true)
        expect(event.start).toBe('2026-03-15T23:30:00')
        // Dernier jour occupé le 16 → fin exclusive le 17 : barre sur le 15 et le 16.
        expect(event.end).toBe('2026-03-17')
      }
    )

    it('20h → 00h (Paris) : bloc horaire sur son jour, pas une barre all-day (AD-7)', () => {
      // 11 juin 18:00Z → 22:00Z = 20h00 → 00h00 à Paris.
      const evening = { ...mockSlots[0], id: 'slot-evening', startTime: '2026-06-11T18:00:00.000Z', endTime: '2026-06-11T22:00:00.000Z' }
      mockUseAdminSlots.mockReturnValue({ slots: [evening], isLoading: false, error: null, refetch: vi.fn() })
      const event = renderHook(() => useEventSlots('event-1'), { wrapper: createWrapper() }).result.current.events[0]
      expect(event.allDay).toBe(false)
      expect(event.classNames).not.toContain('fc-event--multiday')
      expect(event.start).toBe('2026-06-11T20:00:00')
      expect(event.end).toBe('2026-06-12T00:00:00')
    })

    it('Toronto : un instant qui change de jour entre Paris et Toronto', () => {
      // 12 juin 02:30Z = 04h30 le 12 à Paris, 22h30 le 11 à Toronto.
      const late: Slot = {
        ...mockSlots[0],
        id: 'slot-late',
        startTime: '2026-06-12T02:30:00.000Z',
        endTime: '2026-06-12T03:30:00.000Z',
      }
      mockUseAdminSlots.mockReturnValue({ slots: [late], isLoading: false, error: null, refetch: vi.fn() })
      const render = () => renderHook(() => useEventSlots('event-1'), { wrapper: createWrapper() }).result.current.events[0]

      expect(render().start).toBe('2026-06-12T04:30:00')
      setOrgTimezone('America/Toronto')
      try {
        const event = render()
        expect(event.start).toBe('2026-06-11T22:30:00')
        expect(event.end).toBe('2026-06-11T23:30:00')
        expect(event.allDay).toBe(false)
      } finally {
        setOrgTimezone('Europe/Paris')
      }
    })
  })

  describe('Edge cases', () => {
    it('should return empty events array when no slots', () => {
      mockUseAdminSlots.mockReturnValue({
        slots: [],
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      const { result } = renderHook(() => useEventSlots('event-1'), {
        wrapper: createWrapper()
      })

      expect(result.current.events).toEqual([])
    })

    it('should handle slots without availablePlaces property', () => {
      const slotWithoutAvailablePlaces: Slot = {
        id: 'slot-1',
        eventId: 'event-1',
        startTime: '2026-01-26T09:00:00.000Z',
        endTime: '2026-01-26T10:00:00.000Z',
        capacity: 5,
        currentBookings: 2,
        // availablePlaces not defined
        createdAt: '2026-01-20T10:00:00.000Z',
        updatedAt: '2026-01-20T10:00:00.000Z',
        cancelledAt: null,
        cancellationReason: null,
        hourTypeId: null,
      }

      mockUseAdminSlots.mockReturnValue({
        slots: [slotWithoutAvailablePlaces],
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })

      const { result } = renderHook(() => useEventSlots('event-1'), {
        wrapper: createWrapper()
      })

      expect(result.current.events[0].extendedProps.availablePlaces).toBe(3) // 5-2 calculated
      expect(result.current.events[0].extendedProps.status).toBe('partial')
    })
  })
})
