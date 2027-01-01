import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { EventCalendarContent } from '../EventCalendarContent'
import type { EventCalendarHeaderContext } from '../EventCalendarContent'
import { MemberEventStickyHeader } from '@/components/member/MemberEventStickyHeader'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée à Paris.
setOrgTimezone('Europe/Paris')

// ---------------------------------------------------------------------------
// Mocks — on stubbe les enfants lourds (FullCalendar etc.) et les hooks de
// données afin d'isoler le contrat d'extraction : le header injectable.
// `PublicNavHeader` reste RÉEL : c'est la cible de l'assertion anti-régression
// (absence d'avatar / « Se connecter » en contexte membre).
// ---------------------------------------------------------------------------

vi.mock('@/services/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}))

import api from '@/services/api'

type UsePublicSlotsReturn = {
  data: unknown[]
  isLoading: boolean
  isRefetching: boolean
  error: Error | null
  failureCount: number
  dataUpdatedAt: number
}

const mockUsePublicSlots = vi.fn<(...args: unknown[]) => UsePublicSlotsReturn>(() => ({
  data: [],
  isLoading: false,
  isRefetching: false,
  error: null,
  failureCount: 0,
  dataUpdatedAt: 0,
}))
vi.mock('@/hooks/usePublicSlots', () => ({
  usePublicSlots: (...args: unknown[]) => mockUsePublicSlots(...args),
}))
vi.mock('@/hooks/usePollingConfig', () => ({
  usePollingConfig: () => ({ data: { interval: 30000 } }),
}))

// Story 1.6 — le header membre rend MemberReservationsPopover (useMediaQuery).
// jsdom ne fournit pas window.matchMedia → mock obligatoire (défaut desktop).
vi.mock('@/hooks/useMediaQuery', () => ({
  useMediaQuery: vi.fn(() => false),
}))

const mockUseMyReservations = vi.hoisted(() => vi.fn(() => ({ data: [], isLoading: false })))
vi.mock('@/hooks/useReservations', () => ({
  useCreateReservation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useCancelReservationBySlot: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useMyReservations: mockUseMyReservations,
}))
const authState = vi.hoisted(() => ({ isAuthenticated: true as boolean }))
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ isAuthenticated: authState.isAuthenticated }),
}))

// Enfants lourds stubbés (rendu léger + déterministe).
vi.mock('@/components/public/CalendarView', () => ({
  CalendarView: ({ onSelectSlot }: { onSelectSlot: (id: string) => void }) => (
    <div data-testid="calendar-view">
      Calendar
      <button type="button" onClick={() => onSelectSlot('slot-1')}>
        Ouvrir le créneau
      </button>
    </div>
  ),
}))
vi.mock('@/components/public/PublicSlotList', () => ({
  PublicSlotList: () => <div data-testid="public-slot-list">Slots</div>,
}))
vi.mock('@/components/public/ViewToggle', () => ({
  ViewToggle: () => <div data-testid="view-toggle">Toggle</div>,
}))
vi.mock('@/components/public/MyReservationsPanel', () => ({
  MyReservationsPanel: () => <div data-testid="my-reservations-panel">Reservations</div>,
}))
vi.mock('@/components/public/StatusBanner', () => ({
  StatusBanner: () => <div data-testid="status-banner">Status</div>,
}))
vi.mock('@/components/public/PollingIndicator', () => ({
  PollingIndicator: () => <div data-testid="polling-indicator">Polling</div>,
}))
vi.mock('@/components/public/ConnectionStatusIndicator', () => ({
  ConnectionStatusIndicator: () => <div data-testid="connection-status">Connected</div>,
}))
vi.mock('@/components/public/PublicEventHeader', () => ({
  PublicEventHeader: ({ eventDescription }: { eventDescription?: string }) => (
    <div data-testid="public-event-header">{eventDescription ?? null}</div>
  ),
}))
vi.mock('@/components/public/SlotFiltersPanel', () => ({
  SlotFiltersPanel: () => <div data-testid="slot-filters-panel">Filters</div>,
}))

const mockApiGet = vi.mocked(api.get)

const mockEventEnvelope = {
  data: {
    data: {
      id: 'evt-1',
      uuid: 'evt-1',
      name: 'Événement Membre 1',
      description: 'Description de test',
      isPublished: true,
      opensAt: null,
      slots: [],
      canReserve: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  },
}

function createWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

function renderContent(props: {
  uuid?: string
  renderHeader?: (ctx: EventCalendarHeaderContext) => ReactNode
}) {
  return render(
    <EventCalendarContent
      uuid={props.uuid ?? 'evt-1'}
      renderHeader={props.renderHeader ?? undefined}
    />,
    { wrapper: createWrapper() },
  )
}

describe('EventCalendarContent — header injectable (anti-régression S5 / AC2)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockApiGet.mockResolvedValue(mockEventEnvelope)
    mockUsePublicSlots.mockReturnValue({
      data: [],
      isLoading: false,
      isRefetching: false,
      error: null,
      failureCount: 0,
      dataUpdatedAt: 0,
    })
  })

  it('renderHeader membre → header membre rendu, PublicNavHeader/avatar ABSENT (AC2)', async () => {
    renderContent({
      renderHeader: (ctx) => <MemberEventStickyHeader {...ctx} onDeclareHours={() => {}} />,
    })
    // Le calendrier (succès) s'affiche.
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Événement Membre 1' })).toBeInTheDocument()
    })

    // Aucun avatar / menu utilisateur / lien « Se connecter » (PublicNavHeader
    // totalement écarté en contexte membre — cœur de l'AC2 / Décision clé).
    expect(screen.queryByText('Se connecter')).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('renderHeader omis (défaut) → PublicNavHeader rendu (comportement public inchangé)', async () => {
    renderContent({})

    // PublicNavHeader réel : visiteur non authentifié (localStorage vide) →
    // bouton « Se connecter ». Prouve la branche défaut (route publique).
    await waitFor(() => {
      expect(screen.getByText('Se connecter')).toBeInTheDocument()
    })
  })

  it('chargement initial (usePublicEvent ou usePublicSlots) → EventSkeleton', () => {
    // La garde `if (isLoading || isLoadingSlots)` rend le skeleton tant que
    // l'UNE OU l'AUTRE source charge. On force `usePublicSlots.isLoading` ;
    // au premier rendu `usePublicEvent` (réel, via api.get async) charge aussi
    // — les deux convergent sur le même early-return de chargement.
    mockUsePublicSlots.mockReturnValue({
      data: [],
      isLoading: true,
      isRefetching: false,
      error: null,
      failureCount: 0,
      dataUpdatedAt: 0,
    })
    renderContent({})
    expect(document.querySelector('.animate-pulse')).not.toBeNull()
  })

  it("erreur 404 → EventNotFound (défense en profondeur conservée)", async () => {
    const error = new Error('Not found') as Error & { response?: { status: number } }
    error.response = { status: 404 }
    mockApiGet.mockRejectedValue(error)
    renderContent({})
    await waitFor(() => {
      expect(screen.getByText('Événement non trouvé')).toBeInTheDocument()
    })
  })
})

describe('EventCalendarContent — panneau « Mes réservations » de pied (tâche #20)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authState.isAuthenticated = true
    localStorage.clear()
    mockApiGet.mockResolvedValue(mockEventEnvelope)
    mockUsePublicSlots.mockReturnValue({
      data: [],
      isLoading: false,
      isRefetching: false,
      error: null,
      failureCount: 0,
      dataUpdatedAt: 0,
    })
  })

  it('route publique (défaut) → panneau de pied ABSENT', async () => {
    renderContent({})
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Événement Membre 1' })).toBeInTheDocument()
    })
    expect(screen.queryByTestId('my-reservations-panel')).toBeNull()
  })

  it('renderHeader fourni (contexte membre) → panneau de pied ABSENT', async () => {
    renderContent({
      renderHeader: (ctx) => <MemberEventStickyHeader {...ctx} onDeclareHours={() => {}} />,
    })
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Événement Membre 1' })).toBeInTheDocument()
    })
    expect(screen.queryByTestId('my-reservations-panel')).toBeNull()
  })

  it.each([
    [9, 'absents'],
    [10, 'présents'],
  ])('%i créneaux → filtres %s', async (count) => {
    mockUsePublicSlots.mockReturnValue({
      data: Array.from({ length: count }, (_, i) => ({
        id: `slot-${i}`,
        eventId: 'evt-1',
        startTime: `2099-01-${10 + i}T09:00:00Z`,
        endTime: `2099-01-${10 + i}T10:00:00Z`,
        capacity: 2,
        currentBookings: 0,
      })),
      isLoading: false,
      isRefetching: false,
      error: null,
      failureCount: 0,
      dataUpdatedAt: 0,
    })
    renderContent({})
    await screen.findByTestId('view-toggle')
    expect(screen.queryAllByTestId('slot-filters-panel')).toHaveLength(count >= 10 ? 1 : 0)
  })

  it('anonyme (isAuthenticated:false) → useMyReservations appelé avec false (gating anti-401)', () => {
    authState.isAuthenticated = false
    renderContent({})
    expect(mockUseMyReservations).toHaveBeenCalledWith(false)
  })
})

describe('EventCalendarContent — annulation depuis le dialogue du créneau', () => {
  const bookedSlot = {
    id: 'slot-1',
    eventId: 'evt-1',
    startTime: '2099-02-15T14:00:00Z',
    endTime: '2099-02-15T16:00:00Z',
    capacity: 3,
    currentBookings: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    cancelledAt: null,
    cancellationReason: null,
    hourTypeId: null,
  }

  beforeEach(() => {
    vi.clearAllMocks()
    authState.isAuthenticated = true
    localStorage.clear()
    mockApiGet.mockResolvedValue(mockEventEnvelope)
    mockUsePublicSlots.mockReturnValue({
      data: [bookedSlot],
      isLoading: false,
      isRefetching: false,
      error: null,
      failureCount: 0,
      dataUpdatedAt: 0,
    })
    mockUseMyReservations.mockReturnValue({
      data: [{ id: 'b-1', slotId: 'slot-1', userId: 'u-1', createdAt: '2026-01-01T00:00:00Z' }],
      isLoading: false,
    } as never)
  })

  it('un seul dialogue à chaque étape : la confirmation remplace le dialogue du créneau', async () => {
    const user = userEvent.setup()
    renderContent({})
    await user.click(await screen.findByRole('button', { name: 'Ouvrir le créneau' }))

    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.queryByRole('alertdialog')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Annuler ma réservation' }))

    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()

    // Annuler la confirmation rouvre le dialogue du créneau, seul à l'écran.
    await user.click(screen.getByTestId('cancel-dialog-keep-button'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByTestId('slot-detail-dialog')).toBeInTheDocument()
  })

  describe("avant l'ouverture des inscriptions", () => {
    beforeEach(() => {
      mockApiGet.mockResolvedValue({
        data: { data: { ...mockEventEnvelope.data.data, opensAt: '2099-01-19T09:38:00Z' } },
      })
    })

    it("inscrit par un administrateur : peut annuler, prévenu qu'il ne pourra pas réserver à nouveau", async () => {
      const user = userEvent.setup()
      renderContent({})
      await user.click(await screen.findByRole('button', { name: 'Ouvrir le créneau' }))
      await user.click(screen.getByRole('button', { name: 'Annuler ma réservation' }))
      expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(
        /avant l'ouverture des inscriptions, le 19 janvier 2099 à 10:38\./,
      )
    })

    it("non inscrit : la fiche dit quand les inscriptions ouvrent, sans « Réserver »", async () => {
      mockUseMyReservations.mockReturnValue({ data: [], isLoading: false } as never)
      const user = userEvent.setup()
      renderContent({})
      await user.click(await screen.findByRole('button', { name: 'Ouvrir le créneau' }))
      expect(screen.getByRole('dialog')).toHaveTextContent('Les inscriptions ouvrent le 19 janvier 2099 à 10:38')
      expect(screen.queryByRole('button', { name: /Réserver/ })).not.toBeInTheDocument()
    })
  })

  it("inscriptions ouvertes : la confirmation ne parle pas d'ouverture", async () => {
    const user = userEvent.setup()
    renderContent({})
    await user.click(await screen.findByRole('button', { name: 'Ouvrir le créneau' }))
    await user.click(screen.getByRole('button', { name: 'Annuler ma réservation' }))
    expect(screen.getByRole('alertdialog')).not.toHaveTextContent('ouverture des inscriptions')
  })
})

describe('EventCalendarContent — accès réservé non-connecté (cas B, masquage minimal)', () => {
  // Événement privé vu déconnecté : canReserve=false sans mode consultatif
  // (opensAt=null → isConsultative=false). C'est le seul cas verrouillé de la
  // route publique non-connectée.
  const lockedEnvelope = {
    data: {
      data: { ...mockEventEnvelope.data.data, canReserve: false, opensAt: null },
    },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockUsePublicSlots.mockReturnValue({
      data: [],
      isLoading: false,
      isRefetching: false,
      error: null,
      failureCount: 0,
      dataUpdatedAt: 0,
    })
  })

  it('masque le descriptif et affiche la copie « Accès réservé » honnête', async () => {
    mockApiGet.mockResolvedValue(lockedEnvelope)
    renderContent({})
    await waitFor(() => {
      expect(screen.getByText('Accès réservé')).toBeInTheDocument()
    })
    // Descriptif masqué (le mock PublicEventHeader rend la prop eventDescription).
    expect(screen.queryByText('Description de test')).toBeNull()
    // Copie honnête : pas de fausse promesse de réservation.
    expect(screen.queryByText(/Connectez-vous pour voir les créneaux/)).toBeNull()
    expect(
      screen.getByText(/n'est pas ouvert à la consultation publique/),
    ).toBeInTheDocument()
    // Polling du calendrier désactivé en état verrouillé (rien à rafraîchir).
    expect(mockUsePublicSlots).toHaveBeenLastCalledWith('evt-1', true, 0)
  })

  it('événement réservable → descriptif visible (anti-régression)', async () => {
    mockApiGet.mockResolvedValue(mockEventEnvelope)
    renderContent({})
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Événement Membre 1' })).toBeInTheDocument()
    })
    expect(screen.getByText('Description de test')).toBeInTheDocument()
    expect(screen.queryByText('Accès réservé')).toBeNull()
    // Calendrier visible → polling actif (intervalle de config).
    expect(mockUsePublicSlots).toHaveBeenLastCalledWith('evt-1', true, 30000)
  })

  it('mention « Heures de … » (FR86) au-dessus du calendrier quand les créneaux sont affichés', async () => {
    mockApiGet.mockResolvedValue(mockEventEnvelope)
    renderContent({})
    const note = await screen.findByText('Heures de Paris')
    // Avant le calendrier dans l'ordre du document : lue avant les heures.
    expect(note.compareDocumentPosition(screen.getByTestId('calendar-view')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('aucune mention sur la carte verrouillée, ni quand les décalages coïncident', async () => {
    mockApiGet.mockResolvedValue(lockedEnvelope)
    const { unmount } = renderContent({})
    await screen.findByText('Accès réservé')
    expect(screen.queryByText(/^Heures de/)).toBeNull()
    unmount()

    setOrgTimezone('America/Toronto')
    try {
      mockApiGet.mockResolvedValue(mockEventEnvelope)
      renderContent({})
      await screen.findByTestId('calendar-view')
      expect(screen.queryByText(/^Heures de/)).toBeNull()
    } finally {
      setOrgTimezone('Europe/Paris')
    }
  })
})
