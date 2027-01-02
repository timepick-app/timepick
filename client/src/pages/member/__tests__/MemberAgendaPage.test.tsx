import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { Exercise, HourType, MyHours } from '@timepick/shared'
import type { MyAvailableSlot, MySlotBooking } from '@/types/member'
import { MemberAgendaPage } from '../MemberAgendaPage'

// sonner est mocké globalement (src/test/setup.ts) — NE PAS ré-mocker ici.

// Radix Select s'appuie sur releasePointerCapture (absent de jsdom, non couvert par le setup global)
beforeAll(() => {
  if (!('releasePointerCapture' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { value: vi.fn(), configurable: true })
  }
})

// Les vrais hooks (`useMySlots`, `useMyHours`, `useMyExercises`, `useMyAvailableSlots`)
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
  description: null,
  startTime: '2026-07-10T09:00:00.000Z',
  endTime: '2026-07-10T11:00:00.000Z',
  status: 'active',
  ...o,
})

const UPCOMING: MySlotBooking[] = [
  booking({ slotUuid: 'up-1', eventName: 'Atelier photo' }),
  booking({ slotUuid: 'up-2', eventName: 'Stage vidéo', description: 'Montage', status: 'cancelled' }),
]
const AVAILABLE: MyAvailableSlot[] = [
  {
    slotUuid: 'avail-1',
    eventUuid: 'evt-3',
    eventName: 'Conférence IA',
    description: 'Accueil',
    startTime: '2026-07-20T09:00:00.000Z',
    endTime: '2026-07-20T10:00:00.000Z',
    availableSpots: 3,
  },
]

const hoursTotal = (minutes: number) => ({ minutes, hours: Math.round((minutes / 60) * 100) / 100 })

/** Total par exercice demandé ; `reference` = sans `exerciseId`. */
const MINUTES: Record<string, number> = { 'x-2526': 2250, 'x-t1': 150, 'all-time': 2670 }

const hourType = (o: Partial<HourType> & { id: string; name: string; code: string }): HourType => ({
  color: 'blue',
  isDefault: false,
  ...o,
})
const ASSOCIATIVES = hourType({ id: 't-a', name: 'Associatives', code: 'A', isDefault: true })
const FORMATION = hourType({ id: 't-f', name: 'Formation', code: 'F', color: 'teal' })

// ── Serveur simulé ────────────────────────────────────────────────────────────

type HoursResult = MyHours | { status: number; code: string }

let exercisesResponse: Exercise[]
let availableResponse: MyAvailableSlot[]
/** Réponse de `GET /me/events` : seule sa longueur compte ici (vide ⇒ bandeau). */
let eventsResponse: unknown[]
let hourTypesResponse: HourType[]
/** Groupes de `GET /me/profile` ; absents quand l'organisation ne les montre pas. */
let profileGroups: { id: string; name: string }[] | undefined
/** Réponse de `GET /me/slots`. */
let slotsResponse: () => { upcoming: MySlotBooking[] } | { status: number; code: string }
/** Réponse de `GET /me/hours` ; une promesse permet de tenir une requête en attente. */
let hoursResponse: (exerciseId: string | undefined) => HoursResult | Promise<HoursResult>

/**
 * Réponse par défaut de `/me/hours` : l'exercice demandé, sinon la référence,
 * sinon depuis le début ; premier type = `MINUTES`, les suivants 1h.
 */
function resolveHours(exerciseId: string | undefined): HoursResult {
  const resolved = exerciseId
    ? exercisesResponse.find((item) => item.id === exerciseId)
    : (exercisesResponse.find((item) => item.isReference) ?? null)
  if (resolved === undefined) return { status: 404, code: 'EXERCISE_NOT_FOUND' }
  return {
    exercise: resolved,
    hourTypes: hourTypesResponse,
    totals: hourTypesResponse.map((type, index) => ({
      hourTypeId: type.id,
      total: hoursTotal(index === 0 ? MINUTES[resolved?.id ?? 'all-time'] : 60),
    })),
    pendingTotals: [],
    validationRequired: false,
    items: [],
    unvalidatedEntries: [],
  }
}

function fail(result: { status: number; code: string }): never {
  throw Object.assign(new Error('Request failed'), {
    isAxiosError: true,
    response: { status: result.status, data: { error: { code: result.code, message: 'Erreur' } } },
  })
}

function mockServer() {
  apiGet.mockImplementation(async (url: string, config?: { params?: { exerciseId?: string } }) => {
    if (url === '/me/exercises') return { data: { data: exercisesResponse } }
    if (url === '/me/events') return { data: { data: eventsResponse } }
    if (url === '/me/profile') return { data: { data: { groups: profileGroups } } }
    if (url === '/me/available-slots') return { data: { data: availableResponse } }
    if (url === '/me/slots') {
      const result = slotsResponse()
      return 'status' in result ? fail(result) : { data: { data: result } }
    }
    if (url === '/me/hours') {
      const result = await hoursResponse(config?.params?.exerciseId)
      return 'status' in result ? fail(result) : { data: { data: result } }
    }
    throw new Error(`URL inattendue : ${url}`)
  })
}

function renderPage(url = '/me') {
  // `useMySlots` / `useMyHours` fixent leur propre `retry` (500 réessayé) : délai nul pour que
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

/** `exerciseId` de chaque appel `GET /me/hours`, dans l'ordre (`undefined` = sans paramètre). */
function hoursRequests() {
  return apiGet.mock.calls
    .filter(([url]) => url === '/me/hours')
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
  hourTypesResponse = [ASSOCIATIVES]
  slotsResponse = () => ({ upcoming: UPCOMING })
  hoursResponse = resolveHours
  mockServer()
})

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('MemberAgendaPage', () => {
  it('affiche trois cartes ; « Mes créneaux passés » a déménagé dans Mes heures', async () => {
    renderPage()

    for (const title of ['Mes prochains créneaux', 'Mes heures', 'Prochainement sans réservation']) {
      expect(screen.getByRole('heading', { level: 2, name: title })).toBeInTheDocument()
    }
    expect(screen.queryByRole('heading', { name: 'Mes créneaux passés' })).not.toBeInTheDocument()
    expect(within(card('Mes heures')).getByRole('link', { name: 'Voir le détail' })).toHaveAttribute('href', '/me/heures')
  })

  describe('mes heures par exercice', () => {
    it("sans choix, affiche le total de l'exercice de référence au format « 37h30 »", async () => {
      renderPage()

      const hours = card('Mes heures')
      expect(await within(hours).findByText('37h30')).toBeInTheDocument()
      expect(within(hours).getByText('Du 01/09/2025 au 31/08/2026')).toBeInTheDocument()
      expect(within(hours).getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('2025-2026 Référence')
      // Le serveur résout la référence : aucun identifiant n'est envoyé.
      expect(hoursRequests()).toEqual([undefined])
    })

    it('change d’exercice : le total suit, les listes restent affichées', async () => {
      const user = userEvent.setup()
      const quarterHours = Promise.withResolvers<HoursResult>()
      hoursResponse = (id) => (id === 'x-t1' ? quarterHours.promise : resolveHours(id))
      renderPage()
      const hours = card('Mes heures')
      await within(hours).findByText('37h30')

      await user.click(within(hours).getByRole('combobox', { name: 'Exercice' }))
      await user.click(await screen.findByRole('option', { name: 'T1 2025-2026' }))

      // Requête du nouvel exercice en attente : le sélecteur montre déjà le
      // choix, le total de l'ancien exercice n'est plus affiché, les listes restent.
      await waitFor(() =>
        expect(within(hours).getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('T1 2025-2026'),
      )
      expect(within(hours).queryByText('37h30')).not.toBeInTheDocument()
      expect(hours.querySelector('.animate-pulse')).not.toBeNull()
      expect(within(card('Mes prochains créneaux')).getByText('Atelier photo')).toBeInTheDocument()

      quarterHours.resolve(resolveHours('x-t1'))
      expect(await within(hours).findByText('2h30')).toBeInTheDocument()
      expect(within(hours).getByText('Du 01/09/2025 au 31/12/2025')).toBeInTheDocument()
      expect(hoursRequests()).toEqual([undefined, 'x-t1'])
    })

    it("lit l'exercice choisi dans l'URL", async () => {
      renderPage('/me?exerciseId=x-t1')

      expect(await within(card('Mes heures')).findByText('2h30')).toBeInTheDocument()
      expect(hoursRequests()).toEqual(['x-t1'])
    })

    it('sans référence : total depuis le début, proposé aussi dans le sélecteur', async () => {
      exercisesResponse = [exercise({ id: 'x-2526', name: '2025-2026' }), quarter]
      const user = userEvent.setup()
      renderPage()

      const hours = card('Mes heures')
      expect(await within(hours).findByText('44h30')).toBeInTheDocument()
      const select = within(hours).getByRole('combobox', { name: 'Exercice' })
      await waitFor(() => expect(select).toHaveTextContent('Depuis le début'))
      expect(within(hours).getAllByText('Depuis le début').length).toBeGreaterThan(0)

      // Choisir un exercice puis revenir au total depuis le début.
      await user.click(select)
      await user.click(await screen.findByRole('option', { name: '2025-2026' }))
      expect(await within(hours).findByText('37h30')).toBeInTheDocument()
      await user.click(select)
      await user.click(await screen.findByRole('option', { name: 'Depuis le début' }))
      expect(await within(hours).findByText('44h30')).toBeInTheDocument()
      // Le retour au total depuis le début s'affiche depuis le cache de la première lecture, relue en arrière-plan.
      expect(hoursRequests()).toEqual([undefined, 'x-2526', undefined])
    })

    it('sans aucun exercice : total depuis le début, aucun sélecteur', async () => {
      exercisesResponse = []
      renderPage()

      const hours = card('Mes heures')
      expect(await within(hours).findByText('44h30')).toBeInTheDocument()
      expect(within(hours).getByText('Depuis le début')).toBeInTheDocument()
      expect(within(hours).queryByRole('combobox')).not.toBeInTheDocument()
    })

    it("exercice de l'URL supprimé entre-temps : retour à la référence, sans message d'erreur", async () => {
      renderPage('/me?exerciseId=x-supprime')

      const hours = card('Mes heures')
      expect(await within(hours).findByText('37h30')).toBeInTheDocument()
      expect(hoursRequests()).toEqual(['x-supprime', undefined])
      expect(screen.queryByText(/Impossible de charger/)).not.toBeInTheDocument()
      // La liste des exercices est relue : le sélecteur ne propose plus l'exercice disparu.
      await waitFor(() => expect(apiGet.mock.calls.filter(([url]) => url === '/me/exercises')).toHaveLength(2))
    })

    it('« ?exerciseId= » vide vaut absent : une seule lecture, celle de la référence', async () => {
      renderPage('/me?exerciseId=')

      expect(await within(card('Mes heures')).findByText('37h30')).toBeInTheDocument()
      expect(hoursRequests()).toEqual([undefined])
    })

    it('affiche « 0h » quand rien n’est réalisé', async () => {
      hoursResponse = (id) => ({ ...(resolveHours(id) as MyHours), totals: [{ hourTypeId: 't-a', total: hoursTotal(0) }] })
      renderPage()

      expect(await within(card('Mes heures')).findByText('0h')).toBeInTheDocument()
    })

    it('validation requise : heures en attente à côté du total, et la carte dit ce qui est compté', async () => {
      hoursResponse = (id) => ({
        ...(resolveHours(id) as MyHours),
        validationRequired: true,
        pendingTotals: [{ hourTypeId: hourTypesResponse[0].id, total: hoursTotal(180) }],
      })
      renderPage()

      expect(await screen.findByText('3h en attente')).toBeInTheDocument()
      expect(card('Mes heures')).toHaveTextContent('Créneaux terminés et heures déclarées validées, absences exclues')
    })

    it('un seul type : le grand chiffre, sans nom de type (P2)', async () => {
      renderPage()

      const hours = card('Mes heures')
      expect(await within(hours).findByText('37h30')).toBeInTheDocument()
      expect(within(hours).queryByText('Associatives')).not.toBeInTheDocument()
    })

    it('deux types : une ligne par type, zéros compris, jamais de total tous types', async () => {
      hourTypesResponse = [ASSOCIATIVES, FORMATION]
      hoursResponse = (id) => {
        const result = resolveHours(id) as MyHours
        return { ...result, totals: [result.totals[0], { hourTypeId: 't-f', total: hoursTotal(0) }] }
      }
      renderPage()

      const hours = card('Mes heures')
      const rows = (await within(hours).findAllByRole('term')).map((term) => [
        term.textContent,
        term.nextElementSibling?.textContent,
      ])
      expect(rows).toEqual([
        ['Associatives', '37h30'],
        ['Formation', '0h'],
      ])
    })
  })

  describe('créneaux', () => {
    it('signale un créneau annulé par « Annulé »', async () => {
      renderPage()

      const upcoming = card('Mes prochains créneaux')
      const row = (await within(upcoming).findByText('Stage vidéo · Montage')).closest('li') as HTMLElement
      expect(within(row).getByText('Annulé')).toBeInTheDocument()
    })

    it('états vides', async () => {
      slotsResponse = () => ({ upcoming: [] })
      availableResponse = []
      renderPage()

      expect(await screen.findByText('Aucun créneau à venir.')).toBeInTheDocument()
      expect(await screen.findByText('Aucun créneau disponible pour le moment.')).toBeInTheDocument()
    })

    it('états loading → Skeleton', () => {
      apiGet.mockImplementation(() => new Promise(() => {}))
      const { container } = renderPage()

      expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
    })

    it("affiche un message d'erreur quand le chargement échoue", async () => {
      slotsResponse = () => ({ status: 500, code: 'INTERNAL_ERROR' })
      hoursResponse = () => ({ status: 500, code: 'INTERNAL_ERROR' })
      renderPage()

      expect(await screen.findByText('Impossible de charger vos créneaux. Réessayez plus tard.')).toBeInTheDocument()
      expect(await screen.findByText('Impossible de charger vos heures. Réessayez plus tard.')).toBeInTheDocument()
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

    it('rappelle au membre ses groupes, et rien quand ils ne lui sont pas montrés', async () => {
      profileGroups = [{ id: 'g1', name: 'Communication' }, { id: 'g2', name: 'Informatique' }]
      const { unmount } = renderPage()
      expect((await screen.findByText('Communication, Informatique')).parentElement).toHaveTextContent('Vos groupes : Communication, Informatique')
      unmount()

      profileGroups = undefined
      renderPage()
      await screen.findByText('Atelier photo')
      expect(screen.queryByText(/groupe/i)).not.toBeInTheDocument()
    })

    it('au moins un événement : aucun bandeau', async () => {
      renderPage()

      await screen.findByText('Atelier photo')
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })
})
