import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { SharingSettings, SharingTransmission } from '@timepick/shared'

const { toastSuccess, toastError } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: toastError } }))
vi.mock('@/services/api', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }))

import api from '@/services/api'
import { setOrgTimezone } from '@/lib/orgTime'
import { SharingConfigPanel } from '../SharingConfigPanel'

const apiGet = vi.mocked(api.get)
const apiPut = vi.mocked(api.put)
const apiPost = vi.mocked(api.post)
let current: SharingSettings

const settings = (
  granted: boolean,
  { transmission, ...extra }: Partial<SharingSettings> & { transmission?: SharingTransmission } = {},
): SharingSettings => ({
  choices: [
    {
      purpose: 'feedback',
      currentVersion: 1,
      answer: { granted, version: 1, answeredAt: '2026-12-23T09:05:00Z', answeredBy: { firstName: 'Camille', lastName: 'Durand' } },
      transmission: transmission ?? (granted ? 'active' : 'off'),
    },
  ],
  errorsToOperator: false,
  unerasableFeedbackIds: [],
  ...extra,
})

function setup(initial: SharingSettings) {
  current = initial
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SharingConfigPanel />
    </QueryClientProvider>,
  )
  return user
}
const toggle = () => screen.findByRole('switch', { name: 'Transmettre les problèmes et les idées de vos membres' })

describe('SharingConfigPanel — Paramètres → Organisation', () => {
  beforeAll(() => setOrgTimezone('Europe/Paris'))
  beforeEach(() => {
    for (const mock of [apiGet, apiPut, apiPost, toastSuccess, toastError]) mock.mockReset()
    apiGet.mockImplementation(async (url) => ({ data: { data: String(url).includes('polling') ? { interval: 0 } : current } }))
  })

  it.each([
    ['refus', settings(false), 'Transmission désactivée'],
    ['actif', settings(true), 'Transmission active'],
    ['inscription en attente', settings(true, { transmission: 'registering' }), 'Mise en route Les messages partiront automatiquement'],
    ['inscriptions arrêtées', settings(true, { transmission: 'closed' }), "En attente L'équipe TimePick n'accepte pas de nouvelle organisation"],
    ['installation bloquée', settings(true, { transmission: 'blocked' }), "Suspendue Transmission suspendue par l'équipe TimePick"],
  ])('%s : état affiché, auteur et date à l’heure de l’organisation', async (_label, initial, text) => {
    setup(initial)
    expect(await toggle()).toHaveAccessibleDescription(expect.stringContaining(text))
    // « Transmis : … » ne doit pas contredire un état où rien ne part.
    expect(Boolean(screen.queryByText('Quand la transmission est active'))).toBe(initial.choices[0].transmission !== 'active')
    expect(screen.getByText(/Choix enregistré par Camille Durand le 23\/12\/2026 à 10:05\./)).toBeInTheDocument()
  })

  it('inscription en attente : l’état se met à jour seul, puis la relecture s’arrête', async () => {
    apiGet.mockImplementation(async (url) => ({ data: { data: String(url).includes('polling') ? { interval: 20 } : current } }))
    setup(settings(true, { transmission: 'registering' }))
    expect(await screen.findByText('Mise en route')).toBeInTheDocument()
    current = settings(true)
    expect(await screen.findByText('Transmission active')).toBeInTheDocument()
    const reads = apiGet.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(apiGet).toHaveBeenCalledTimes(reads)
  })

  it('auteur supprimé', async () => {
    const initial = settings(false)
    initial.choices[0].answer!.answeredBy = null
    setup(initial)
    expect(await screen.findByText(/par un administrateur dont le compte a été supprimé/)).toBeInTheDocument()
  })

  it('activer : enregistré aussitôt, sans confirmation', async () => {
    const user = setup(settings(false))
    apiPut.mockResolvedValue({ data: { data: settings(true) } })
    await user.click(await toggle())
    expect(apiPut).toHaveBeenCalledWith('/admin/settings/sharing', {
      origin: 'settings',
      answers: { feedback: { granted: true, version: 1 } },
    })
    await waitFor(async () => expect(await toggle()).toBeChecked())
  })

  it('désactiver : confirmation d’abord, Annuler ne change rien', async () => {
    const user = setup(settings(true))
    await user.click(await toggle())
    const dialog = await screen.findByRole('alertdialog', { name: 'Arrêter la transmission des messages ?' })
    expect(dialog).toHaveTextContent('Les messages en attente ne partiront pas, même si vous redonnez votre accord.')
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }))
    expect(apiPut).not.toHaveBeenCalled()
    expect(await toggle()).toBeChecked()

    apiPut.mockResolvedValue({ data: { data: settings(false) } })
    await user.click(await toggle())
    await user.click(await screen.findByRole('button', { name: 'Arrêter la transmission' }))
    await waitFor(async () => expect(await toggle()).not.toBeChecked())
    expect(toastSuccess).toHaveBeenCalledWith("Choix enregistré : les problèmes et les idées de vos membres ne sont pas transmis à l'équipe TimePick.")
  })

  it('échec : le choix précédent reste affiché, et le message le dit', async () => {
    const user = setup(settings(false))
    apiPut.mockRejectedValue(new Error('boom'))
    await user.click(await toggle())
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Votre choix n'a pas été enregistré : le choix précédent reste en vigueur. Réessayez.",
      ),
    )
    expect(await toggle()).not.toBeChecked()
  })

  it('erreurs : choix indépendant, avec sa propre confirmation', async () => {
    const both = (errors: boolean): SharingSettings => {
      const [feedback] = settings(true).choices
      return settings(true, {
        choices: [feedback, { ...feedback, purpose: 'errors', transmission: errors ? 'active' : 'off', answer: { ...feedback.answer!, granted: errors } }],
      })
    }
    const user = setup(both(true))
    const errors = await screen.findByRole('switch', { name: "Transmettre les erreurs techniques de l'application" })
    expect(errors).toHaveAccessibleDescription(expect.stringContaining("En France, 30 jours"))
    apiPut.mockResolvedValue({ data: { data: both(false) } })
    await user.click(errors)
    expect(await screen.findByRole('alertdialog', { name: 'Arrêter la transmission des erreurs ?' })).toHaveTextContent(
      'elles sont effacées au bout de 30 jours',
    )
    await user.click(screen.getByRole('button', { name: 'Arrêter la transmission' }))
    await waitFor(() => expect(errors).not.toBeChecked())
    expect(screen.getByText(/L'arrêt prend effet immédiatement\./)).toBeInTheDocument()
    expect(apiPut).toHaveBeenCalledWith('/admin/settings/sharing', {
      origin: 'settings',
      answers: { errors: { granted: false, version: 1 } },
    })
    expect(await toggle()).toBeChecked()
  })

  it('un enregistrement en cours bloque aussi l’autre choix', async () => {
    const [feedback] = settings(false).choices
    const user = setup(settings(false, { choices: [feedback, { ...feedback, purpose: 'errors' }] }))
    apiPut.mockReturnValue(new Promise(() => {}))
    await user.click(await toggle())
    for (const control of screen.getAllByRole('switch')) expect(control).toBeDisabled()
  })

  it("suivi propre à l'exploitant : pas d'interrupteur pour les erreurs, l'explication à la place", async () => {
    setup(settings(true, { errorsToOperator: true }))
    expect(await screen.findByText(/utilise son propre outil de suivi des erreurs/)).toBeInTheDocument()
    expect(screen.getAllByRole('switch')).toHaveLength(1)
  })

  it('effacement impossible : références affichées et copiables', async () => {
    const ids = ['11111111-2222-4333-8444-555555555555', '11111111-2222-4333-8444-666666666666']
    const user = setup(settings(false, { unerasableFeedbackIds: ids }))
    expect(await screen.findByText(/2 copies n'ont pas pu être effacées automatiquement/)).toBeInTheDocument()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await user.click(screen.getByRole('button', { name: 'Copier' }))
    expect(writeText).toHaveBeenCalledWith(ids.join('\n'))

    apiPost.mockResolvedValue({ data: { data: settings(false) } })
    await user.click(screen.getByRole('button', { name: 'Références transmises' }))
    expect(apiPost).not.toHaveBeenCalled()
    await user.click(await screen.findByRole('button', { name: "Oui, retirer l'alerte" }))
    expect(apiPost).toHaveBeenCalledWith('/admin/settings/sharing/references-sent', { feedbackIds: ids })
    await waitFor(() => expect(screen.queryByText(/n'ont pas pu être effacées/)).not.toBeInTheDocument())
  })
})
