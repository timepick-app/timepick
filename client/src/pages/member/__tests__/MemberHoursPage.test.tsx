import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { Exercise, HourType, MyHours, MyHoursEntryItem, MyHoursItem } from '@timepick/shared'
import { MemberHoursPage } from '../MemberHoursPage'

// Radix Select / Popover s'appuient sur des API absentes de jsdom.
beforeAll(() => {
  if (!('releasePointerCapture' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { value: vi.fn(), configurable: true })
  }
  if (!('hasPointerCapture' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', { value: () => false, configurable: true })
  }
  if (!('scrollIntoView' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: vi.fn(), configurable: true })
  }
})

const openHourEntryForm = vi.fn()
const openEdit = vi.fn()
const openDuplicate = vi.fn()
const requestDelete = vi.fn()
vi.mock('@/components/hours/HourEntryFormProvider', () => ({
  useHourEntryForm: () => ({ open: openHourEntryForm, openEdit, openDuplicate, requestDelete }),
}))

// Les vrais hooks tournent : seule la couche HTTP est simulée.
vi.mock('@/services/api', () => ({ default: { get: vi.fn() } }))

import api from '@/services/api'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

const apiGet = vi.mocked(api.get)

const ASSOCIATIVES: HourType = { id: 't-a', name: 'Associatives', code: 'A', color: 'blue', isDefault: true }
const FORMATION: HourType = { id: 't-f', name: 'Formation', code: 'F', color: 'teal', isDefault: false }
const EXERCISE: Exercise = {
  id: 'x-2526',
  name: '2025-2026',
  startsOn: '2025-09-01',
  endsOn: '2026-08-31',
  isReference: true,
  isEnded: false,
}

// Du plus récent au plus ancien, comme le serveur.
const ITEMS: MyHoursItem[] = [
  {
    // 23:30Z = 00h30 le 13 mars à Paris (UTC+1), 19h30 le 12 à New York (process).
    source: 'entry',
    id: 'e-night',
    hourTypeId: 't-a',
    startTime: '2026-03-12T23:30:00Z',
    endTime: '2026-03-13T00:30:00Z',
    durationMinutes: 60,
    eventId: null,
    eventName: null,
    comment: 'Veille',
    status: 'validated',
    reviewedAt: null,
    rejectionReason: null,
    revision: 1,
    changedByAdmin: null,
  },
  {
    source: 'entry',
    id: 'e1',
    hourTypeId: 't-f',
    startTime: '2026-03-12T17:00:00Z',
    endTime: '2026-03-12T19:30:00Z',
    durationMinutes: 150,
    eventId: 'evt-atelier',
    eventName: 'Atelier photo',
    comment: 'Préparation du matériel',
    status: 'validated',
    reviewedAt: null,
    rejectionReason: null,
    revision: 1,
    changedByAdmin: null,
  },
  {
    source: 'booking',
    id: 'b1',
    hourTypeId: 't-a',
    startTime: '2026-03-12T08:00:00Z',
    endTime: '2026-03-12T10:00:00Z',
    durationMinutes: 120,
    eventId: 'evt-atelier',
    eventName: 'Atelier photo',
    isAbsent: false,
  },
  {
    source: 'booking',
    id: 'b2',
    hourTypeId: 't-a',
    startTime: '2026-02-01T09:00:00Z',
    endTime: '2026-02-01T10:00:00Z',
    durationMinutes: 60,
    eventId: 'evt-accueil',
    eventName: 'Permanence accueil',
    isAbsent: true,
  },
]

let hoursResponse: () => MyHours | 'error'

function respond(types: HourType[], items: MyHoursItem[] = ITEMS, exercise: Exercise | null = EXERCISE): MyHours {
  return {
    exercise,
    hourTypes: types,
    totals: types.map((type) => ({ hourTypeId: type.id, total: { minutes: type.id === 't-a' ? 120 : 150, hours: 0 } })),
    pendingTotals: [],
    validationRequired: false,
    items,
    unvalidatedEntries: [],
  }
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/me/heures']}>
        <MemberHoursPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Lignes de la liste : texte de chaque `<li>`. */
function rows(): HTMLElement[] {
  return within(screen.getByRole('heading', { level: 2, name: "Détail de l'exercice" }).closest('.rounded-lg') as HTMLElement)
    .getAllByRole('listitem')
}

const originalWidth = window.innerWidth

beforeEach(() => {
  vi.clearAllMocks()
  // Sous md : la liste est la vue par défaut.
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true })
  hoursResponse = () => respond([ASSOCIATIVES, FORMATION])
  apiGet.mockImplementation(async (url: string) => {
    if (url !== '/me/hours') throw new Error(`URL inattendue : ${url}`)
    const result = hoursResponse()
    if (result === 'error') {
      throw Object.assign(new Error('Request failed'), { isAxiosError: true, response: { status: 500, data: {} } })
    }
    return { data: { data: result } }
  })
})

afterEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true })
})

describe('MemberHoursPage', () => {
  it('totaux de l’exercice par type, période de l’exercice', async () => {
    renderPage()

    const totals = (await screen.findByText('Du 01/09/2025 au 31/08/2026')).closest('.rounded-lg') as HTMLElement
    expect(within(totals).getAllByRole('term').map((term) => [term.textContent, term.nextElementSibling?.textContent])).toEqual([
      ['Associatives', '2h'],
      ['Formation', '2h30'],
    ])
  })

  it('sans exercice : totaux « Depuis le début »', async () => {
    hoursResponse = () => respond([ASSOCIATIVES], ITEMS, null)
    renderPage()

    expect(await screen.findByText('Depuis le début')).toBeInTheDocument()
  })

  it('liste par défaut sous md : groupée par jour, du plus récent au plus ancien', async () => {
    renderPage()

    await screen.findByText('Préparation du matériel')
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'vendredi 13 mars 2026',
      'jeudi 12 mars 2026',
      'dimanche 1er février 2026',
    ])
    expect(screen.getByRole('radio', { name: 'Vue liste' })).toHaveAttribute('aria-checked', 'true')
  })

  it('deux types : origine « Déclaration », pastille + nom complet, absence, lien vers l’événement', async () => {
    renderPage()

    await screen.findByText('Préparation du matériel')
    const [, declared, booked, absent] = rows()
    expect(declared).toHaveTextContent('18:00 → 20:30')
    expect(within(declared).getByText('Déclaration')).toBeInTheDocument()
    expect(within(declared).getByText('Formation')).toBeInTheDocument()
    expect(within(declared).queryByRole('link')).not.toBeInTheDocument()
    expect(declared).toHaveTextContent('2h30')

    expect(within(booked).queryByText('Déclaration')).not.toBeInTheDocument()
    expect(within(booked).getByRole('link', { name: 'Atelier photo' })).toHaveAttribute('href', '/me/events/evt-atelier')
    expect(within(booked).getByText('Associatives')).toBeInTheDocument()

    expect(within(absent).getByText('Absent')).toBeInTheDocument()
    expect(absent).toHaveTextContent('—')
  })

  it('menu d’une heure déclarée : Modifier, Dupliquer pour une autre date, Supprimer ; aucun menu sur un créneau', async () => {
    const user = userEvent.setup()
    renderPage()

    await screen.findByText('Préparation du matériel')
    const [, declared, booked] = rows()
    expect(within(booked).queryByRole('button', { name: /^Actions/ })).toBeNull()
    const trigger = within(declared).getByRole('button', { name: 'Actions de la déclaration du 12 mars, 18:00–20:30' })

    const choose = async (name: string) => {
      await user.click(trigger)
      expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
        'Modifier',
        'Dupliquer pour une autre date',
        'Supprimer',
      ])
      await user.click(screen.getByRole('menuitem', { name }))
      await vi.waitFor(() => expect(trigger).toHaveFocus())
    }
    await choose('Modifier')
    await choose('Dupliquer pour une autre date')
    await choose('Supprimer')

    for (const action of [openEdit, openDuplicate, requestDelete]) expect(action.mock.calls).toEqual([[ITEMS[1]]])
  })

  it('trace « Ajoutée / Modifiée par un administrateur le … » sans nom, sur les seules heures écrites par un admin (FR98)', async () => {
    const [night, declared, ...rest] = ITEMS as [MyHoursEntryItem, MyHoursEntryItem, ...MyHoursItem[]]
    hoursResponse = () =>
      respond([ASSOCIATIVES, FORMATION], [
        { ...night, changedByAdmin: { kind: 'created', at: '2026-03-14T09:00:00Z' } },
        // 23:30Z le 14 = 00h30 le 15 à Paris : la date suit le fuseau de l'organisation.
        { ...declared, changedByAdmin: { kind: 'modified', at: '2026-03-14T23:30:00Z' } },
        ...rest,
      ])
    renderPage()

    await screen.findByText('Préparation du matériel')
    const [nightRow, declaredRow, bookedRow] = rows()
    expect(nightRow).toHaveTextContent('Ajoutée par un administrateur le 14 mars 2026')
    expect(declaredRow).toHaveTextContent('Modifiée par un administrateur le 15 mars 2026')
    expect(bookedRow).not.toHaveTextContent(/administrateur/)
  })

  it('aucune trace sur une heure écrite par le membre lui-même', async () => {
    renderPage()
    await screen.findByText('Préparation du matériel')
    expect(screen.queryByText(/par un administrateur/)).toBeNull()
  })

  it('un seul type : ni nom de type dans la liste, ni filtre Type (P2)', async () => {
    hoursResponse = () => respond([ASSOCIATIVES], ITEMS.map((item) => ({ ...item, hourTypeId: 't-a' })))
    renderPage()

    await screen.findByText('Préparation du matériel')
    expect(screen.queryByText('Associatives')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Type')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Événement' })).toHaveTextContent('Tous les événements')
  })

  it('filtre par événement, avec recherche', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Préparation du matériel')

    await user.click(screen.getByRole('combobox', { name: 'Événement' }))
    await user.type(screen.getByPlaceholderText('Rechercher un événement…'), 'atel')
    await user.click(screen.getByRole('option', { name: 'Atelier photo' }))
    expect(rows()).toHaveLength(2)
    expect(screen.queryByText('Permanence accueil')).not.toBeInTheDocument()
  })

  it('« Aucun événement » : seulement les heures déclarées sans événement', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Préparation du matériel')

    await user.click(screen.getByRole('combobox', { name: 'Événement' }))
    await user.click(screen.getByRole('option', { name: 'Aucun événement' }))
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent('Veille')
  })

  it('combine les filtres événement et type', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Préparation du matériel')

    await user.click(screen.getByRole('combobox', { name: 'Événement' }))
    await user.click(screen.getByRole('option', { name: 'Atelier photo' }))

    await user.click(screen.getByRole('combobox', { name: 'Type' }))
    await user.click(await screen.findByRole('option', { name: 'Formation' }))
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent('Préparation du matériel')

    // Formation et Permanence accueil : aucune ligne.
    await user.click(screen.getByRole('combobox', { name: 'Événement' }))
    await user.click(screen.getByRole('option', { name: 'Permanence accueil' }))
    expect(screen.getByText('Aucune heure ne correspond à ces filtres.')).toBeInTheDocument()
  })

  describe('déclarations non validées', () => {
    const base = ITEMS[1] as MyHoursEntryItem
    const rejected: MyHoursEntryItem = { ...base, id: 'r1', startTime: '2019-05-04T08:00:00Z', endTime: '2019-05-04T10:00:00Z', comment: null, status: 'rejected', reviewedAt: '2026-03-14T09:00:00Z', rejectionReason: 'Mauvais jour' }
    const pending = (n: number): MyHoursEntryItem => ({ ...base, id: `p${n}`, comment: `Attente ${n}`, status: 'pending' })
    const block = (name: RegExp) => within(screen.getByRole('heading', { level: 2, name }).closest('.rounded-lg') as HTMLElement)

    it('refusée hors exercice : visible avec motif et date, sans nom, corrigeable ; totaux en attente à part', async () => {
      hoursResponse = () => ({
        ...respond([ASSOCIATIVES, FORMATION], []),
        pendingTotals: [{ hourTypeId: 't-f', total: { minutes: 180, hours: 3 } }],
        validationRequired: true,
        unvalidatedEntries: [pending(1), rejected],
      })
      const user = userEvent.setup()
      renderPage()

      expect(await screen.findByText('3h en attente')).toBeInTheDocument()
      const row = block(/^À corriger$/).getByRole('listitem')
      // Dits par le titre de la carte.
      for (const said of ['Refusée', 'Déclaration']) expect(within(row).queryByText(said)).toBeNull()
      expect(row).toHaveTextContent('Motif du refus : Mauvais jour')
      expect(row).toHaveTextContent('Refusée par un administrateur le 14 mars 2026')
      await user.click(within(row).getByRole('button', { name: /^Actions/ }))
      await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))
      await vi.waitFor(() => expect(openEdit).toHaveBeenCalledWith(rejected))
      expect(block(/^En attente de validation$/).getByText('Attente 1')).toBeInTheDocument()
    })

    it('longue liste en attente : trois lignes, le reste à la demande', async () => {
      hoursResponse = () => ({ ...respond([ASSOCIATIVES], []), unvalidatedEntries: [1, 2, 3, 4, 5].map(pending) })
      renderPage()
      await screen.findByText('Attente 1')
      const card = block(/^En attente/)
      expect(card.getAllByRole('listitem')).toHaveLength(3)
      await userEvent.click(card.getByRole('button', { name: 'Afficher les 5 déclarations' }))
      expect(card.getAllByRole('listitem')).toHaveLength(5)
    })

    it('refusée puis corrigée : le focus suit la déclaration dans « En attente »', async () => {
      let entries = [rejected]
      hoursResponse = () => ({ ...respond([ASSOCIATIVES], []), unvalidatedEntries: entries })
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter><MemberHoursPage /></MemoryRouter>
        </QueryClientProvider>,
      )
      ;(await screen.findByRole('button', { name: /^Actions/ })).focus()
      entries = [{ ...rejected, status: 'pending', rejectionReason: null, reviewedAt: null }]
      await queryClient.invalidateQueries({ queryKey: ['me', 'hours'] })
      await vi.waitFor(() => expect(block(/^En attente/).getByRole('button', { name: /^Actions/ })).toHaveFocus())
    })
  })

  it('aucune heure : texte et « Déclarer des heures » centrés, sans bascule de vue ; le bouton ouvre la déclaration', async () => {
    hoursResponse = () => respond([ASSOCIATIVES], [])
    renderPage()

    expect(await screen.findByText('Aucune heure sur cet exercice.')).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(screen.queryByRole('group', { name: "Mode d'affichage" })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Déclarer des heures' }))
    expect(openHourEntryForm).toHaveBeenCalledWith()
  })

  it('exercice pas encore commencé : explication sans second bouton « Déclarer des heures »', async () => {
    hoursResponse = () => respond([ASSOCIATIVES], [], { ...EXERCISE, startsOn: '2099-09-01', endsOn: '2100-08-31' })
    renderPage()

    expect(await screen.findByText('Aucune heure sur cet exercice.')).toBeInTheDocument()
    expect(screen.getByText("Cet exercice n'a pas encore commencé : aucune heure n'y est encore comptée.")).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Déclarer des heures' })).not.toBeInTheDocument()
  })

  it('échec de chargement : une seule bannière destructive', async () => {
    hoursResponse = () => 'error'
    renderPage()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Impossible de charger vos heures.')
    expect(screen.queryByText("Totaux de l'exercice")).not.toBeInTheDocument()
  })
})
