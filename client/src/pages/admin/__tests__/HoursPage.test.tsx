import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { Exercise, HourType, HoursTable, MemberHoursRow, DeclaredHourEntry } from '@timepick/shared'
import { setOrgTimezone } from '@/lib/orgTime'
import HoursPage from '../HoursPage'

// Radix Select s'appuie sur releasePointerCapture (absent de jsdom, non couvert par le setup global)
beforeAll(() => {
  if (!('releasePointerCapture' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { value: vi.fn(), configurable: true })
  }
})

vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }))
vi.mock('@/hooks/useAdminAuth', () => ({ useAdminAuth: () => ({ isAuthChecked: true }) }))
vi.mock('@/components/layout/AdminLayout', () => ({
  AdminLayout: ({ children, pageActions }: { children: React.ReactNode; pageActions?: React.ReactNode }) => (
    <div>
      {pageActions}
      {children}
    </div>
  ),
}))
// Les vrais hooks (`useExercises`, `useHours`) tournent : seule la couche HTTP
// est simulée, pour que la forme des requêtes soit vérifiée elle aussi.
vi.mock('@/services/api', () => ({ default: { get: vi.fn() } }))

import api from '@/services/api'

const apiGet = vi.mocked(api.get)

const exercise = (o: Partial<Exercise> & { id: string; name: string }): Exercise => ({
  startsOn: '2025-09-01',
  endsOn: '2026-08-31',
  isReference: false,
  isEnded: false,
  ...o,
})
const reference = exercise({ id: 'x-2526', name: '2025-2026', isReference: true })
const quarter = exercise({ id: 'x-t1', name: 'T1 2025-2026', endsOn: '2025-12-31' })

const total = (minutes: number) => ({ minutes, hours: Math.round((minutes / 60) * 100) / 100 })

/** Un seul type : la ligne porte un total, celui de ce type. */
const ONE_TYPE: HourType[] = [{ id: 'ht-1', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }]

const row = (o: Partial<MemberHoursRow> & { userId: string; firstName: string; minutes: number }): MemberHoursRow => ({
  lastName: 'Fixture',
  realizedSlots: 1,
  absences: 0,
  ...o,
  totals: [{ hourTypeId: 'ht-1', total: total(o.minutes) }],
})
const rows = [
  row({ userId: 'u-alice', firstName: 'Alice', lastName: 'Martin', minutes: 2250, realizedSlots: 3, absences: 1 }),
  row({ userId: 'u-bruno', firstName: 'Bruno', lastName: 'Durand', minutes: 2290, realizedSlots: 3 }),
  row({ userId: 'u-chloe', firstName: 'Chloé', lastName: null, minutes: 0, realizedSlots: 0, absences: 1 }),
]

/** Deux types : « Associatives » (défaut) puis « Formation », dans l'ordre du serveur. */
const TWO_TYPES: HourType[] = [
  { id: 'ht-asso', name: 'Associatives', code: 'A', color: 'blue' as const, isDefault: true },
  { id: 'ht-form', name: 'Formation', code: 'F', color: 'amber' as const, isDefault: false },
]
const twoTypeRow = (
  o: Omit<MemberHoursRow, 'totals'> & { asso: number; form: number },
): MemberHoursRow => ({
  userId: o.userId,
  firstName: o.firstName,
  lastName: o.lastName,
  realizedSlots: o.realizedSlots,
  absences: o.absences,
  totals: [
    { hourTypeId: 'ht-asso', total: total(o.asso) },
    { hourTypeId: 'ht-form', total: total(o.form) },
  ],
})
const twoTypeRows = [
  twoTypeRow({ userId: 'u-alice', firstName: 'Alice', lastName: 'Martin', realizedSlots: 3, absences: 1, asso: 2250, form: 180 }),
  twoTypeRow({ userId: 'u-bruno', firstName: 'Bruno', lastName: 'Durand', realizedSlots: 3, absences: 0, asso: 2190, form: 100 }),
  // N'a que des heures déclarées : aucun créneau, présent quand même.
  twoTypeRow({ userId: 'u-denis', firstName: 'Denis', lastName: 'Petit', realizedSlots: 0, absences: 0, asso: 60, form: 330 }),
]

const PENDING: DeclaredHourEntry = {
  source: 'entry',
  id: 'h-1',
  hourTypeId: 'ht-1',
  startTime: '2026-06-12T08:00:00.000Z',
  endTime: '2026-06-12T10:00:00.000Z',
  durationMinutes: 120,
  eventId: null,
  eventName: null,
  comment: null,
  status: 'pending',
  revision: 1,
  review: null,
  rejectionReason: null,
  lastChange: { kind: 'created', at: '2026-06-12T11:00:00.000Z', by: { firstName: 'Alice', lastName: null } },
  member: { id: 'u-alice', firstName: 'Alice', lastName: 'Martin' },
}

/** Réponses du serveur simulé : la liste d'exercices, et le tableau par exercice demandé. */
let exercisesResponse: Exercise[]
let pendingQueue: DeclaredHourEntry[]
let pollingInterval: number
let hoursResponse: (exerciseId: string | undefined) => HoursTable | { status: number; code: string; message: string }

function mockServer() {
  apiGet.mockImplementation(async (url: string, config?: { params?: { exerciseId?: string } }) => {
    if (url === '/admin/exercises') return { data: { data: exercisesResponse } }
    if (url === '/admin/hours') {
      const result = hoursResponse(config?.params?.exerciseId)
      if ('status' in result) {
        throw Object.assign(new Error('Request failed'), {
          isAxiosError: true,
          response: { status: result.status, data: { error: { code: result.code, message: result.message } } },
        })
      }
      return { data: { data: result } }
    }
    // Panneau du membre et formulaire admin (story 29.8).
    const member = url.match(/^\/admin\/users\/([^/]+)\/(hours|events|hour-entries\/last)$/)
    if (member) {
      const data = member[2] === 'hours' ? { exercise: reference, hourTypes: ONE_TYPE, totals: [], items: [], unvalidatedElsewhere: [] } : member[2] === 'events' ? [] : null
      return { data: { data } }
    }
    if (url === '/admin/hour-entries') return { data: { data: { hourTypes: ONE_TYPE, total: pendingQueue.length, entries: pendingQueue } } }
    if (url === '/admin/hour-entries/pending/count') return { data: { data: { count: pendingQueue.length } } }
    if (url === '/admin/hours/validation') return { data: { data: { enabled: true, pendingEntries: 0 } } }
    if (url === '/me/config/polling-interval') return { data: { data: { interval: pollingInterval } } }
    if (url === '/me/hour-types') return { data: { data: ONE_TYPE } }
    if (url === '/admin/users?limit=1000') return { data: { users: [], pagination: { page: 1, limit: 1000, total: 0, totalPages: 0 } } }
    if (url === '/admin/hours/export') {
      return { data: new Blob(['\uFEFFExercice'], { type: 'text/csv' }), headers: {} }
    }
    throw new Error(`URL inattendue : ${url}`)
  })
}

function renderPage(url = '/admin/heures') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <HoursPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { queryClient }
}

/** Paramètres de chaque appel `GET /admin/hours`, dans l'ordre. */
function hoursRequests() {
  return apiGet.mock.calls.filter(([url]) => url === '/admin/hours').map(([, config]) => config)
}

/** Prénoms des lignes du tableau, dans l'ordre affiché. */
function firstNames(): string[] {
  const [, ...bodyRows] = screen.getAllByRole('row')
  return bodyRows.map((tr) => within(tr).getAllByRole('cell')[0].textContent ?? '')
}

describe('HoursPage', () => {
  beforeEach(() => {
    apiGet.mockReset()
    exercisesResponse = [reference, quarter]
    pendingQueue = []
    pollingInterval = 0
    hoursResponse = (exerciseId) =>
      exerciseId === quarter.id ? { exercise: quarter, hourTypes: ONE_TYPE, rows: rows.slice(0, 1) }
        : { exercise: reference, hourTypes: ONE_TYPE, rows }
    mockServer()
  })

  it("affiche les heures de chaque membre de l'exercice résolu par le serveur, au format « 12h30 »", async () => {
    renderPage()

    const bruno = await screen.findByRole('row', { name: /Bruno/ })
    // Sans choix explicite, aucun exerciseId n'est envoyé : le serveur résout la référence.
    expect(hoursRequests()).toEqual([{ params: undefined }])
    expect(screen.getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('2025-2026 Référence')
    expect(screen.getByText('Du 01/09/2025 au 31/08/2026')).toBeInTheDocument()

    expect(within(bruno).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'Bruno',
      'Durand',
      '3',
      '38h10',
      '0',
    ])
    // Membre n'ayant que des absences : présent, à 0h.
    const chloe = screen.getByRole('row', { name: /Chloé/ })
    expect(within(chloe).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['Chloé', '—', '0', '0h', '1'])
    expect(screen.getByRole('region', { name: 'Totaux par membre' })).toBeInTheDocument()
  })

  it.each([
    ['aucun exercice', () => ({ exercises: [], table: { exercise: null, hourTypes: ONE_TYPE, rows: [] } })],
    ['aucune référence', () => ({ exercises: [quarter], table: { exercise: null, hourTypes: ONE_TYPE, rows: [] } })],
    ['erreur du tableau', () => ({ exercises: [reference], table: { status: 404, code: 'EXERCISE_NOT_FOUND', message: 'x' } })],
  ])('« Déclarations » affichées avec %s', async (_label, state) => {
    setOrgTimezone('Europe/Paris')
    const { exercises, table } = state()
    exercisesResponse = exercises
    hoursResponse = () => table
    pendingQueue = [PENDING]
    renderPage('/admin/heures?tab=declarations')

    expect(await screen.findByRole('heading', { name: 'Déclarations' })).toHaveAccessibleDescription('1 déclaration')
    expect(screen.queryByRole('region', { name: 'Totaux par membre' })).toBeNull()
  })

  it('ouverte sur les totaux : le bloc signale les heures à valider et y mène, focus compris', async () => {
    setOrgTimezone('Europe/Paris')
    pendingQueue = [PENDING]
    const user = userEvent.setup()
    renderPage('/admin/heures?exerciseId=x-t1')

    await user.click(await screen.findByRole('button', { name: 'Traiter' }))
    expect(screen.getByRole('radio', { name: 'Déclarations, 1 à valider' })).toHaveFocus()
    expect(await screen.findByRole('region', { name: 'Déclarations' })).toBeInTheDocument()
    expect(screen.queryByText(/Elles ne comptent pas encore/)).toBeNull()

    // Retour aux totaux : l'exercice choisi est conservé.
    await user.click(screen.getByRole('radio', { name: 'Totaux par membre' }))
    expect(screen.getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('T1 2025-2026')
  })

  it('rien à valider : ni bloc ni nombre', async () => {
    renderPage()
    await screen.findByRole('row', { name: /Bruno/ })
    expect(screen.getByRole('radio', { name: 'Déclarations' })).toBeInTheDocument()
    expect(screen.queryByText(/sont à valider/)).toBeNull()
  })

  it('décision prise ailleurs : les totaux et le bloc suivent, sans action', async () => {
    pollingInterval = 30
    renderPage()
    await screen.findByRole('row', { name: /Bruno/ })

    pendingQueue = [PENDING]
    hoursResponse = () => ({ exercise: reference, hourTypes: ONE_TYPE, rows: rows.slice(0, 1) })
    expect(await screen.findByText(/sont à valider/)).toBeInTheDocument()
    await vi.waitFor(() => expect(firstNames()).toEqual(['Alice']))
  })

  it('trie les heures sur les minutes et range les noms absents en dernier dans les deux sens', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    await screen.findByRole('row', { name: /Bruno/ })

    await user.click(screen.getByRole('button', { name: 'Heures réalisées' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Décroissant' }))
    // 2290 > 2250 > 0 ; un tri de chaînes placerait « 0h » puis « 37h30 » avant « 38h10 ».
    expect(firstNames()).toEqual(['Bruno', 'Alice', 'Chloé'])

    await user.click(screen.getByRole('button', { name: 'Nom' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Croissant' }))
    expect(firstNames()).toEqual(['Bruno', 'Alice', 'Chloé'])

    await user.click(screen.getByRole('button', { name: 'Nom' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Décroissant' }))
    expect(firstNames()).toEqual(['Alice', 'Bruno', 'Chloé'])
  })

  it('avec un seul type, une seule colonne « Heures réalisées », sans nom de type', async () => {
    renderPage()
    await screen.findByRole('row', { name: /Bruno/ })

    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Prénom',
      'Nom',
      'Créneaux réalisés',
      'Heures réalisées',
      'Absences',
    ])
  })

  it('avec deux types, une colonne par type dans l’ordre du serveur, membre n’ayant que des heures déclarées compris', async () => {
    hoursResponse = () => ({ exercise: reference, hourTypes: TWO_TYPES, rows: twoTypeRows })
    renderPage()
    const denis = await screen.findByRole('row', { name: /Denis/ })

    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Prénom',
      'Nom',
      'Créneaux réalisés',
      'Associatives',
      'Formation',
      'Absences',
    ])
    expect(screen.queryByRole('button', { name: 'Heures réalisées' })).not.toBeInTheDocument()
    expect(within(denis).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'Denis',
      'Petit',
      '0',
      '1h',
      '5h30',
      '0',
    ])
    const bruno = screen.getByRole('row', { name: /Bruno/ })
    expect(within(bruno).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'Bruno',
      'Durand',
      '3',
      '36h30',
      '1h40',
      '0',
    ])
  })

  it('trie une colonne de type sur ses minutes, par DataTableColumnHeader', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    hoursResponse = () => ({ exercise: reference, hourTypes: TWO_TYPES, rows: twoTypeRows })
    renderPage()
    await screen.findByRole('row', { name: /Denis/ })

    await user.click(screen.getByRole('button', { name: 'Formation' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Décroissant' }))
    // 330 > 180 > 100 : l'ordre inverse de la colonne Associatives.
    expect(firstNames()).toEqual(['Denis', 'Alice', 'Bruno'])

    await user.click(screen.getByRole('button', { name: 'Associatives' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Décroissant' }))
    expect(firstNames()).toEqual(['Alice', 'Bruno', 'Denis'])
  })

  it("l'export porte l'exercice résolu par le serveur, même sans exerciseId dans l'URL", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    await screen.findByRole('row', { name: /Bruno/ })

    await user.click(screen.getByRole('button', { name: 'Exporter' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Détail par créneau et déclaration' }))

    expect(apiGet).toHaveBeenCalledWith('/admin/hours/export', {
      params: { exerciseId: reference.id, format: 'detail' },
      responseType: 'blob',
    })
  })

  it("choisir un autre exercice l'envoie au serveur en paramètre exerciseId", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    await screen.findByRole('row', { name: /Bruno/ })

    await user.click(screen.getByRole('combobox', { name: 'Exercice' }))
    await user.click(await screen.findByRole('option', { name: 'T1 2025-2026' }))

    expect(await screen.findByText('Du 01/09/2025 au 31/12/2025')).toBeInTheDocument()
    expect(hoursRequests().at(-1)).toEqual({ params: { exerciseId: 'x-t1' } })
    expect(firstNames()).toEqual(['Alice'])
  })

  it("sans aucun exercice, n'affiche aucune donnée et invite à en créer un (FR70)", async () => {
    exercisesResponse = []
    hoursResponse = () => ({ exercise: null, hourTypes: ONE_TYPE, rows: [] })
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Aucun exercice' })).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Créer un exercice' })).toHaveAttribute(
      'href',
      '/admin/settings?tab=hours',
    )
  })

  it("sans aucun exercice, l'invitation à en créer un l'emporte sur le 404 d'un exerciseId périmé", async () => {
    exercisesResponse = []
    hoursResponse = () => ({ status: 404, code: 'EXERCISE_NOT_FOUND', message: "Cet exercice n'existe plus." })
    renderPage('/admin/heures?exerciseId=deleted')

    expect(await screen.findByRole('link', { name: 'Créer un exercice' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('sans exercice de référence, invite à en choisir un (FR68)', async () => {
    exercisesResponse = [quarter]
    hoursResponse = () => ({ exercise: null, hourTypes: ONE_TYPE, rows: [] })
    renderPage()

    expect(await screen.findByRole('status')).toHaveTextContent("Aucun exercice de référence n'est désigné")
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Exporter' })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('Choisir un exercice')
    expect(screen.getByRole('link', { name: 'Paramètres → Heures' })).toHaveAttribute(
      'href',
      '/admin/settings?tab=hours',
    )
  })

  it("un exercice de l'URL supprimé entre-temps : message du serveur, sélecteur sur son invite", async () => {
    hoursResponse = () => ({ status: 404, code: 'EXERCISE_NOT_FOUND', message: "Cet exercice n'existe plus." })
    renderPage('/admin/heures?exerciseId=deleted')

    expect(await screen.findByRole('alert')).toHaveTextContent("Cet exercice n'existe plus.")
    expect(hoursRequests()).toEqual([{ params: { exerciseId: 'deleted' } }])
    expect(screen.getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('Choisir un exercice')
  })

  describe('panneau du membre (story 29.8)', () => {
    // Le formulaire lit le fuseau de l'organisation (dates et horaires).
    beforeEach(() => setOrgTimezone('Europe/Paris'))
    const memberRequests = () => apiGet.mock.calls.filter(([url]) => url === '/admin/users/u-bruno/hours')

    it('un clic simple sur la ligne (hors prénom) ouvre le panneau du membre, sur l’exercice affiché', async () => {
      const user = userEvent.setup()
      renderPage()
      const bruno = await screen.findByRole('row', { name: /Bruno/ })

      await user.click(within(bruno).getByText('Durand'))

      expect(await screen.findByRole('dialog', { name: 'Heures de Bruno Durand' })).toBeInTheDocument()
      await vi.waitFor(() => expect(memberRequests()).toEqual([['/admin/users/u-bruno/hours', { params: { exerciseId: reference.id } }]]))
    })

    it('au clavier : le prénom est un bouton focalisable qui ouvre le panneau', async () => {
      const user = userEvent.setup()
      renderPage()
      const button = await screen.findByRole('button', { name: 'Heures de Bruno Durand' })

      button.focus()
      await user.keyboard('{Enter}')

      expect(await screen.findByRole('dialog', { name: 'Heures de Bruno Durand' })).toBeInTheDocument()
    })

    it('le prénom en bouton n’empêche pas le tri par prénom', async () => {
      const user = userEvent.setup()
      renderPage()
      await screen.findByRole('row', { name: /Bruno/ })

      await user.click(screen.getByRole('button', { name: /^Prénom/ }))
      await user.click(await screen.findByRole('menuitem', { name: /Décroissant/ }))

      expect(firstNames()).toEqual(['Chloé', 'Bruno', 'Alice'])
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('« Ajouter des heures » de l’en-tête ouvre le panneau d’ajout, champ Membre en premier', async () => {
      const user = userEvent.setup()
      renderPage()

      await user.click(await screen.findByRole('button', { name: 'Ajouter des heures' }))

      const sheet = await screen.findByRole('dialog', { name: 'Ajouter des heures' })
      expect(within(sheet).getByRole('combobox', { name: 'Membre' })).toHaveFocus()
    })
  })
})
