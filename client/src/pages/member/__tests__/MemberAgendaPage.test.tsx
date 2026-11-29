import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { Exercise } from '@timepick/shared'
import type { MyAvailableSlot, MySlotBooking, MySlotsResponse } from '@/types/member'
import { MemberAgendaPage } from '../MemberAgendaPage'

// sonner est mocké globalement (src/test/setup.ts) — NE PAS ré-mocker ici.

// Radix Select s'appuie sur releasePointerCapture (absent de jsdom, non couvert par le setup global)
beforeAll(() => {
  if (!('releasePointerCapture' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { value: vi.fn(), configurable: true })
  }
})

// Les vrais hooks (`useMySlots`, `useMyExercises`, `useMyAvailableSlots`)
// tournent : seule la couche HTTP est simulée, pour que la forme des requêtes
// soit vérifiée elle aussi.
vi.mock('@/services/api', () => ({ default: { get: vi.fn() } }))

const { authUser } = vi.hoisted(() => ({ authUser: { role: 'user' as 'admin' | 'user' } }))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: authUser }) }))

import api from '@/services/api'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

const apiGet = vi.mocked(api.get)

// ── Fixtures ──────────────────────────────────────────────────────────────────

const exercise = (o: Partial<Exercise> & { id: string; name: string }): Exercise => ({
  startsOn: '2025-09-01',
  endsOn: '2026-08-31',
  isReference: false,
  isEnded: false,
  ...o,
})
const reference = exercise({ id: 'x-2526', name: '2025-2026', isReference: true })
const quarter = exercise({ id: 'x-t1', name: 'T1 2025-2026', endsOn: '2025-12-31' })

const booking = (o: Partial<MySlotBooking> & { slotUuid: string; eventName: string }): MySlotBooking => ({
  eventUuid: 'evt-1',
  startTime: '2026-07-10T09:00:00.000Z',
  endTime: '2026-07-10T11:00:00.000Z',
  status: 'active',
  ...o,
})

const UPCOMING: MySlotBooking[] = [
  booking({ slotUuid: 'up-1', eventName: 'Atelier photo' }),
  booking({ slotUuid: 'up-2', eventName: 'Stage vidéo', status: 'cancelled' }),
]
const PAST: MySlotBooking[] = [
  booking({
    slotUuid: 'past-1',
    eventName: 'Permanence accueil',
    startTime: '2026-01-10T09:00:00.000Z',
    endTime: '2026-01-10T12:30:00.000Z',
    status: 'absent',
  }),
  booking({
    slotUuid: 'past-2',
    eventName: 'Rangement local',
    startTime: '2025-10-04T08:00:00.000Z',
    endTime: '2025-10-04T10:30:00.000Z',
  }),
]

const AVAILABLE: MyAvailableSlot[] = [
  {
    slotUuid: 'avail-1',
    eventUuid: 'evt-3',
    eventName: 'Conférence IA',
    startTime: '2026-07-20T09:00:00.000Z',
    endTime: '2026-07-20T10:00:00.000Z',
    availableSpots: 3,
  },
]

const hoursTotal = (minutes: number) => ({ minutes, hours: Math.round((minutes / 60) * 100) / 100 })

/** Total par exercice demandé ; `reference` = sans `exerciseId`. */
const MINUTES: Record<string, number> = { 'x-2526': 2250, 'x-t1': 150, 'all-time': 2670 }

// ── Serveur simulé ────────────────────────────────────────────────────────────

type SlotsResult = MySlotsResponse | { status: number; code: string }

let exercisesResponse: Exercise[]
let availableResponse: MyAvailableSlot[]
/** Réponse de `GET /me/events` : seule sa longueur compte ici (vide ⇒ bandeau). */
let eventsResponse: unknown[]
/** Réponse de `GET /me/slots` ; une promesse permet de tenir une requête en attente. */
let slotsResponse: (exerciseId: string | undefined) => SlotsResult | Promise<SlotsResult>

/** Réponse par défaut : l'exercice demandé, sinon la référence, sinon depuis le début. */
function resolveSlots(exerciseId: string | undefined): SlotsResult {
  const resolved = exerciseId
    ? exercisesResponse.find((item) => item.id === exerciseId)
    : (exercisesResponse.find((item) => item.isReference) ?? null)
  if (resolved === undefined) return { status: 404, code: 'EXERCISE_NOT_FOUND' }
  return {
    upcoming: UPCOMING,
    past: PAST,
    nextCursor: null,
    exercise: resolved,
    totalRealized: hoursTotal(MINUTES[resolved?.id ?? 'all-time']),
  }
}

function mockServer() {
  apiGet.mockImplementation(async (url: string, config?: { params?: { exerciseId?: string } }) => {
    if (url === '/me/exercises') return { data: { data: exercisesResponse } }
    if (url === '/me/events') return { data: { data: eventsResponse } }
    if (url === '/me/available-slots') return { data: { data: availableResponse } }
    if (url === '/me/slots') {
      const result = await slotsResponse(config?.params?.exerciseId)
      if ('status' in result) {
        throw Object.assign(new Error('Request failed'), {
          isAxiosError: true,
          response: { status: result.status, data: { error: 'Erreur', code: result.code } },
        })
      }
      return { data: { data: result } }
    }
    throw new Error(`URL inattendue : ${url}`)
  })
}

function renderPage(url = '/me') {
  // `useMySlots` fixe son propre `retry` (500 réessayé) : délai nul pour que
  // l'état d'erreur arrive sans attendre la temporisation réelle.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <MemberAgendaPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** `exerciseId` de chaque appel `GET /me/slots`, dans l'ordre (`undefined` = sans paramètre). */
function slotsRequests() {
  return apiGet.mock.calls
    .filter(([url]) => url === '/me/slots')
    .map(([, config]) => (config as { params?: { exerciseId?: string } } | undefined)?.params?.exerciseId)
}

/** Carte dont le titre (h2) est `title`. */
function card(title: string): HTMLElement {
  const heading = screen.getByRole('heading', { level: 2, name: title })
  return heading.closest('.rounded-lg') as HTMLElement
}

beforeEach(() => {
  vi.clearAllMocks()
  exercisesResponse = [reference, quarter]
  eventsResponse = [{ uuid: 'evt-1', name: 'Atelier photo' }]
  authUser.role = 'user'
  availableResponse = AVAILABLE
  slotsResponse = resolveSlots
  mockServer()
})

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('MemberAgendaPage', () => {
  it('affiche les quatre cartes', async () => {
    renderPage()

    for (const title of ['Mes prochains créneaux', 'Heures réalisées', 'Prochainement sans réservation', 'Mes créneaux passés']) {
      expect(screen.getByRole('heading', { level: 2, name: title })).toBeInTheDocument()
    }
  })

  describe('heures réalisées par exercice', () => {
    it("sans choix, affiche le total de l'exercice de référence au format « 37 h 30 »", async () => {
      renderPage()

      const hours = card('Heures réalisées')
      expect(await within(hours).findByText('37 h 30')).toBeInTheDocument()
      expect(within(hours).getByText('Du 01/09/2025 au 31/08/2026')).toBeInTheDocument()
      expect(within(hours).getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('2025-2026 (référence)')
      // Le serveur résout la référence : aucun identifiant n'est envoyé.
      expect(slotsRequests()).toEqual([undefined])
    })

    it('change d’exercice : le total suit, les listes restent affichées', async () => {
      const user = userEvent.setup()
      const quarterSlots = Promise.withResolvers<SlotsResult>()
      slotsResponse = (id) => (id === 'x-t1' ? quarterSlots.promise : resolveSlots(id))
      renderPage()
      const hours = card('Heures réalisées')
      await within(hours).findByText('37 h 30')

      await user.click(within(hours).getByRole('combobox', { name: 'Exercice' }))
      await user.click(await screen.findByRole('option', { name: 'T1 2025-2026' }))

      // Requête du nouvel exercice en attente : le sélecteur montre déjà le
      // choix, le total de l'ancien exercice n'est plus affiché, les listes restent.
      await waitFor(() =>
        expect(within(hours).getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('T1 2025-2026'),
      )
      expect(within(hours).queryByText('37 h 30')).not.toBeInTheDocument()
      expect(hours.querySelector('.animate-pulse')).not.toBeNull()
      expect(within(card('Mes prochains créneaux')).getByText('Atelier photo')).toBeInTheDocument()

      quarterSlots.resolve(resolveSlots('x-t1'))
      expect(await within(hours).findByText('2 h 30')).toBeInTheDocument()
      expect(within(hours).getByText('Du 01/09/2025 au 31/12/2025')).toBeInTheDocument()
      expect(slotsRequests()).toEqual([undefined, 'x-t1'])
    })

    it("lit l'exercice choisi dans l'URL", async () => {
      renderPage('/me?exerciseId=x-t1')

      expect(await within(card('Heures réalisées')).findByText('2 h 30')).toBeInTheDocument()
      expect(slotsRequests()).toEqual(['x-t1'])
    })

    it('sans référence : total depuis le début, proposé aussi dans le sélecteur', async () => {
      exercisesResponse = [exercise({ id: 'x-2526', name: '2025-2026' }), quarter]
      const user = userEvent.setup()
      renderPage()

      const hours = card('Heures réalisées')
      expect(await within(hours).findByText('44 h 30')).toBeInTheDocument()
      const select = within(hours).getByRole('combobox', { name: 'Exercice' })
      await waitFor(() => expect(select).toHaveTextContent('Depuis le début'))
      expect(within(hours).getAllByText('Depuis le début').length).toBeGreaterThan(0)

      // Choisir un exercice puis revenir au total depuis le début.
      await user.click(select)
      await user.click(await screen.findByRole('option', { name: '2025-2026' }))
      expect(await within(hours).findByText('37 h 30')).toBeInTheDocument()
      await user.click(select)
      await user.click(await screen.findByRole('option', { name: 'Depuis le début' }))
      expect(await within(hours).findByText('44 h 30')).toBeInTheDocument()
      // Le retour au total depuis le début est servi par le cache de la première lecture.
      expect(slotsRequests()).toEqual([undefined, 'x-2526'])
    })

    it('sans aucun exercice : total depuis le début, aucun sélecteur', async () => {
      exercisesResponse = []
      renderPage()

      const hours = card('Heures réalisées')
      expect(await within(hours).findByText('44 h 30')).toBeInTheDocument()
      expect(within(hours).getByText('Depuis le début')).toBeInTheDocument()
      expect(within(hours).queryByRole('combobox')).not.toBeInTheDocument()
    })

    it("exercice de l'URL supprimé entre-temps : retour à la référence, sans message d'erreur", async () => {
      renderPage('/me?exerciseId=x-supprime')

      const hours = card('Heures réalisées')
      expect(await within(hours).findByText('37 h 30')).toBeInTheDocument()
      expect(slotsRequests()).toEqual(['x-supprime', undefined])
      expect(screen.queryByText(/Impossible de charger/)).not.toBeInTheDocument()
      // La liste des exercices est relue : le sélecteur ne propose plus l'exercice disparu.
      await waitFor(() => expect(apiGet.mock.calls.filter(([url]) => url === '/me/exercises')).toHaveLength(2))
    })

    it('« ?exerciseId= » vide vaut absent : une seule lecture, celle de la référence', async () => {
      renderPage('/me?exerciseId=')

      expect(await within(card('Heures réalisées')).findByText('37 h 30')).toBeInTheDocument()
      expect(slotsRequests()).toEqual([undefined])
    })

    it('affiche « 0 h » quand rien n’est réalisé', async () => {
      slotsResponse = (id) => ({ ...(resolveSlots(id) as MySlotsResponse), totalRealized: hoursTotal(0) })
      renderPage()

      expect(await within(card('Heures réalisées')).findByText('0 h')).toBeInTheDocument()
    })
  })

  describe('créneaux', () => {
    it('signale un créneau passé marqué absent par « Absent », sans auteur', async () => {
      renderPage()

      const past = card('Mes créneaux passés')
      const absentRow = (await within(past).findByText('Permanence accueil')).closest('li') as HTMLElement
      expect(within(absentRow).getByText('Absent')).toBeInTheDocument()
      expect(within(absentRow).getByText('10 janv. 2026')).toBeInTheDocument()
      const presentRow = within(past).getByText('Rangement local').closest('li') as HTMLElement
      expect(within(presentRow).queryByText('Absent')).not.toBeInTheDocument()
      expect(within(past).getByText(/Un créneau marqué « Absent » ne compte pas/)).toBeInTheDocument()
    })

    it('signale un créneau annulé par « Annulé »', async () => {
      renderPage()

      const upcoming = card('Mes prochains créneaux')
      const row = (await within(upcoming).findByText('Stage vidéo')).closest('li') as HTMLElement
      expect(within(row).getByText('Annulé')).toBeInTheDocument()
    })

    it('états vides', async () => {
      slotsResponse = (id) => ({ ...(resolveSlots(id) as MySlotsResponse), upcoming: [], past: [] })
      availableResponse = []
      renderPage()

      expect(await screen.findByText('Aucun créneau à venir.')).toBeInTheDocument()
      expect(screen.getByText('Aucun créneau passé.')).toBeInTheDocument()
      expect(await screen.findByText('Aucun créneau disponible pour le moment.')).toBeInTheDocument()
    })

    it('états loading → Skeleton', () => {
      apiGet.mockImplementation(() => new Promise(() => {}))
      const { container } = renderPage()

      expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
    })

    it("affiche un message d'erreur quand le chargement échoue", async () => {
      slotsResponse = () => ({ status: 500, code: 'INTERNAL_ERROR' })
      renderPage()

      expect(await screen.findByText('Impossible de charger vos créneaux. Réessayez plus tard.')).toBeInTheDocument()
      expect(screen.getByText('Impossible de charger les heures réalisées. Réessayez plus tard.')).toBeInTheDocument()
      expect(screen.getByText('Impossible de charger vos créneaux passés. Réessayez plus tard.')).toBeInTheDocument()
      // Erreur ≠ vide.
      expect(screen.queryByText('Aucun créneau à venir.')).not.toBeInTheDocument()
    })
  })

  describe('espace membre vide', () => {
    it('membre sans événement publié : bandeau explicatif, sans lien d’administration', async () => {
      eventsResponse = []
      renderPage()

      const banner = await screen.findByRole('status')
      expect(banner).toHaveTextContent("Vous n'êtes invité à aucun événement publié pour le moment.")
      expect(within(banner).queryByRole('link')).not.toBeInTheDocument()
    })

    it('administrateur sans invitation : bandeau qui mène aux événements', async () => {
      eventsResponse = []
      authUser.role = 'admin'
      renderPage()

      const banner = await screen.findByRole('status')
      expect(banner).toHaveTextContent("ajoutez-vous aux invités d'un événement publié")
      expect(within(banner).getByRole('link', { name: 'Événements' })).toHaveAttribute('href', '/admin/events')
    })

    it('au moins un événement : aucun bandeau', async () => {
      renderPage()

      await screen.findByText('Atelier photo')
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })
})
