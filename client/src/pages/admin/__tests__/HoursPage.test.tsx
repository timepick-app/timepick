import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { Exercise, HoursTable, MemberHoursRow } from '@timepick/shared'
import HoursPage from '../HoursPage'

// Radix Select s'appuie sur releasePointerCapture (absent de jsdom, non couvert par le setup global)
beforeAll(() => {
  if (!('releasePointerCapture' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { value: vi.fn(), configurable: true })
  }
})

vi.mock('@/hooks/useAdminAuth', () => ({ useAdminAuth: () => ({ isAuthChecked: true }) }))
vi.mock('@/components/layout/AdminLayout', () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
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

const row = (o: Partial<MemberHoursRow> & { userId: string; firstName: string; minutes: number }): MemberHoursRow => ({
  lastName: 'Fixture',
  realizedSlots: 1,
  absences: 0,
  ...o,
  realized: { minutes: o.minutes, hours: Math.round((o.minutes / 60) * 100) / 100 },
})
const rows = [
  row({ userId: 'u-alice', firstName: 'Alice', lastName: 'Martin', minutes: 2250, realizedSlots: 3, absences: 1 }),
  row({ userId: 'u-bruno', firstName: 'Bruno', lastName: 'Durand', minutes: 2290, realizedSlots: 3 }),
  row({ userId: 'u-chloe', firstName: 'Chloé', lastName: null, minutes: 0, realizedSlots: 0, absences: 1 }),
]

/** Réponses du serveur simulé : la liste d'exercices, et le tableau par exercice demandé. */
let exercisesResponse: Exercise[]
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
    if (url === '/admin/hours/export') {
      return { data: new Blob(['\uFEFFExercice'], { type: 'text/csv' }), headers: {} }
    }
    throw new Error(`URL inattendue : ${url}`)
  })
}

function renderPage(url = '/admin/heures') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <HoursPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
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
    hoursResponse = (exerciseId) =>
      exerciseId === quarter.id ? { exercise: quarter, rows: rows.slice(0, 1) } : { exercise: reference, rows }
    mockServer()
  })

  it("affiche les heures de chaque membre de l'exercice résolu par le serveur, au format « 12 h 30 »", async () => {
    renderPage()

    const bruno = await screen.findByRole('row', { name: /Bruno/ })
    // Sans choix explicite, aucun exerciseId n'est envoyé : le serveur résout la référence.
    expect(hoursRequests()).toEqual([{ params: undefined }])
    expect(screen.getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('2025-2026 (référence)')
    expect(screen.getByText('Du 01/09/2025 au 31/08/2026')).toBeInTheDocument()

    expect(within(bruno).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'Bruno',
      'Durand',
      '3',
      '38 h 10',
      '0',
    ])
    // Membre n'ayant que des absences : présent, à 0 h.
    const chloe = screen.getByRole('row', { name: /Chloé/ })
    expect(within(chloe).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['Chloé', '—', '0', '0 h', '1'])
  })

  it('trie les heures sur les minutes et range les noms absents en dernier dans les deux sens', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    await screen.findByRole('row', { name: /Bruno/ })

    await user.click(screen.getByRole('button', { name: 'Heures réalisées' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Décroissant' }))
    // 2290 > 2250 > 0 ; un tri de chaînes placerait « 0 h » puis « 37 h 30 » avant « 38 h 10 ».
    expect(firstNames()).toEqual(['Bruno', 'Alice', 'Chloé'])

    await user.click(screen.getByRole('button', { name: 'Nom' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Croissant' }))
    expect(firstNames()).toEqual(['Bruno', 'Alice', 'Chloé'])

    await user.click(screen.getByRole('button', { name: 'Nom' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Décroissant' }))
    expect(firstNames()).toEqual(['Alice', 'Bruno', 'Chloé'])
  })

  it("l'export porte l'exercice résolu par le serveur, même sans exerciseId dans l'URL", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    await screen.findByRole('row', { name: /Bruno/ })

    await user.click(screen.getByRole('button', { name: 'Exporter' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Détail par créneau' }))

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
    hoursResponse = () => ({ exercise: null, rows: [] })
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Aucun exercice' })).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Créer un exercice' })).toHaveAttribute(
      'href',
      '/admin/settings?tab=exercises',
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
    hoursResponse = () => ({ exercise: null, rows: [] })
    renderPage()

    expect(await screen.findByRole('status')).toHaveTextContent("Aucun exercice de référence n'est désigné")
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Exporter' })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('Choisir un exercice')
    expect(screen.getByRole('link', { name: 'Paramètres → Exercices' })).toHaveAttribute(
      'href',
      '/admin/settings?tab=exercises',
    )
  })

  it("un exercice de l'URL supprimé entre-temps : message du serveur, sélecteur sur son invite", async () => {
    hoursResponse = () => ({ status: 404, code: 'EXERCISE_NOT_FOUND', message: "Cet exercice n'existe plus." })
    renderPage('/admin/heures?exerciseId=deleted')

    expect(await screen.findByRole('alert')).toHaveTextContent("Cet exercice n'existe plus.")
    expect(hoursRequests()).toEqual([{ params: { exerciseId: 'deleted' } }])
    expect(screen.getByRole('combobox', { name: 'Exercice' })).toHaveTextContent('Choisir un exercice')
  })
})
