import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { FeedbackDetail, FeedbackListItem } from '@timepick/shared'
import { setOrgTimezone } from '@/lib/orgTime'
import FeedbackPage from '../FeedbackPage'

// Radix Select s'appuie sur releasePointerCapture (absent de jsdom, non couvert par le setup global)
beforeAll(() => {
  if (!('releasePointerCapture' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { value: vi.fn(), configurable: true })
  }
  setOrgTimezone('Europe/Paris')
})

vi.mock('@/hooks/useAdminAuth', () => ({ useAdminAuth: () => ({ isAuthChecked: true }) }))
vi.mock('@/components/layout/AdminLayout', () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
// Les vrais hooks tournent : seule la couche HTTP est simulée.
vi.mock('@/services/api', () => ({ default: { get: vi.fn(), patch: vi.fn(), post: vi.fn() } }))
const { toastError, toastSuccess, toastInfo } = vi.hoisted(() => ({ toastError: vi.fn(), toastSuccess: vi.fn(), toastInfo: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: toastError, info: toastInfo } }))

import api from '@/services/api'

const apiGet = vi.mocked(api.get)
const apiPatch = vi.mocked(api.patch)
const apiPost = vi.mocked(api.post)
/** Transmission à l'équipe TimePick activée sur l'instance (`/public/config`). */
let forwardingConfigured: boolean

const item = (o: Partial<FeedbackListItem> & { id: string; createdAt: string }): FeedbackListItem => ({
  type: 'bug',
  status: 'new',
  excerpt: 'Le bouton ne répond pas',
  authorFirstName: 'Alice',
  authorLastName: 'Martin',
  ...o,
})

// Ordre du serveur : le plus récent d'abord.
const LIST: FeedbackListItem[] = [
  item({ id: 'f-new', createdAt: '2026-12-18T09:42:00.000Z' }),
  item({ id: 'f-mid', createdAt: '2026-12-10T09:00:00.000Z', status: 'in_progress', type: 'question', authorFirstName: 'Bruno', authorLastName: null }),
  item({ id: 'f-old', createdAt: '2026-12-01T09:00:00.000Z', status: 'closed', type: 'idea', excerpt: 'Une idée ancienne' }),
]

const EVENT_ID = '11111111-2222-4333-8444-555555555555'

const detail = (o: Partial<FeedbackDetail> = {}): FeedbackDetail => ({
  id: 'f-new',
  type: 'bug',
  status: 'new',
  message: 'Ligne 1\n<b>gras</b>',
  context: {
    appVersion: '0.42.1',
    path: '/me/events/abc',
    eventId: EVENT_ID,
    viewport: { width: 390, height: 844 },
    userAgent: 'Mozilla/5.0 Test',
    language: 'fr-FR',
    timeZone: 'Europe/Paris',
    clientTime: '2026-12-18T10:42:00+01:00',
    sentryEventId: null,
    role: 'user',
    recentErrors: [{ kind: 'api', method: 'GET', url: '/api/slots', status: 500, code: 'INTERNAL_ERROR', at: '2026-12-18T09:41:00.000Z' }],
  },
  forwardStatus: 'disabled',
  forwardNumber: null,
  closedAt: null,
  createdAt: '2026-12-18T09:42:00.000Z',
  updatedAt: '2026-12-18T09:42:00.000Z',
  author: { id: 'u-alice', email: 'alice@example.com', firstName: 'Alice', lastName: 'Martin' },
  ...o,
})

let listResponse: FeedbackListItem[] | 'error'
let detailResponse: FeedbackDetail | 'error'
/** Réponse du serveur à `PATCH` : par défaut, le détail mis à jour. */
let patchFailure: unknown

const axiosError = (status: number, code?: string) =>
  Object.assign(new Error('Request failed'), {
    isAxiosError: true,
    response: { status, data: code ? { error: { code, message: 'message du serveur' } } : {} },
  })

function mockServer() {
  apiGet.mockImplementation(async (url: string) => {
    if (url === '/admin/feedback') {
      if (listResponse === 'error') throw axiosError(500)
      return { data: { data: listResponse } }
    }
    if (url === '/public/config') return { data: { data: { sentryDsn: null, feedbackForwarding: forwardingConfigured ? 'active' : 'off' } } }
    if (url === '/admin/feedback/f-new') {
      if (detailResponse === 'error') throw axiosError(500)
      return { data: { data: detailResponse } }
    }
    throw new Error(`URL inattendue : ${url}`)
  })
  apiPatch.mockImplementation(async (_url: string, body: unknown) => {
    if (patchFailure) throw patchFailure
    if (detailResponse === 'error') throw new Error('détail absent')
    const status = (body as { status: FeedbackDetail['status'] }).status
    detailResponse = { ...detailResponse, status, closedAt: status === 'closed' ? '2026-12-18T10:00:00.000Z' : null }
    return { data: { data: detailResponse } }
  })
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/feedback']}>
        <FeedbackPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Colonne d'une ligne du tableau, dans l'ordre affiché. */
function column(index: number): string[] {
  const [, ...bodyRows] = screen.getAllByRole('row')
  return bodyRows.map((tr) => within(tr).getAllByRole('cell')[index].textContent ?? '')
}

describe('FeedbackPage', () => {
  beforeEach(() => {
    apiGet.mockReset()
    apiPatch.mockReset()
    apiPost.mockReset()
    toastError.mockReset()
    toastSuccess.mockReset()
    toastInfo.mockReset()
    forwardingConfigured = false
    patchFailure = undefined
    listResponse = LIST
    detailResponse = detail()
    mockServer()
  })

  it('liste tous les retours, traités compris, du plus récent au plus ancien, en heure de l’organisation', async () => {
    renderPage()
    await screen.findByRole('row', { name: /Bruno/ })

    expect(column(0)).toEqual(['18/12/2026 10:42', '10/12/2026 10:00', '01/12/2026 10:00'])
    expect(column(1)).toEqual(['Problème', 'Question', 'Idée'])
    expect(column(2)).toEqual(['Alice Martin', 'Bruno', 'Alice Martin'])
    expect(column(4)).toEqual(['Nouveau', 'En cours', 'Traité'])
  })

  it('trie le statut dans l’ordre du traitement et la date dans l’ordre chronologique', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    await screen.findByRole('row', { name: /Bruno/ })
    const sortBy = async (title: string, direction: 'Croissant' | 'Décroissant') => {
      const header = screen.getByRole('columnheader', { name: title })
      await user.click(within(header).getByRole('button', { name: title }))
      await user.click(await screen.findByRole('menuitem', { name: direction }))
    }

    await sortBy('Statut', 'Décroissant')
    // Alphabétique décroissant donnerait « Traité, Nouveau, En cours ».
    expect(column(4)).toEqual(['Traité', 'En cours', 'Nouveau'])

    await sortBy('Date', 'Croissant')
    expect(column(0)).toEqual(['01/12/2026 10:00', '10/12/2026 10:00', '18/12/2026 10:42'])
  })

  it('ouvre le détail au clavier : message en texte brut, chemin jamais en lien, contexte lisible', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    const opener = await screen.findByRole('button', { name: 'Problème · Alice Martin, reçu le 18/12/2026 10:42' })
    opener.focus()
    await user.keyboard('{Enter}')

    const sheet = await screen.findByRole('dialog', { name: 'Problème · Alice Martin' })
    const message = await within(sheet).findByText(/<b>gras<\/b>/)
    expect(message.textContent).toBe('Ligne 1\n<b>gras</b>')
    expect(sheet.querySelector('b')).toBeNull()

    expect(within(sheet).getByText('/me/events/abc').closest('a')).toBeNull()
    expect(within(sheet).getByRole('link', { name: "Ouvrir l'événement" })).toHaveAttribute('href', `/admin/events/${EVENT_ID}/edit`)
    expect(within(sheet).getByRole('link', { name: 'Répondre par e-mail' })).toHaveAttribute('href', 'mailto:alice@example.com')
    expect(within(sheet).getByText('390 × 844 px')).toBeInTheDocument()
    expect(within(sheet).getByText('Membre')).toBeInTheDocument()
    // Heure lue par l'auteur, avec son décalage ; erreur d'API en une ligne, heure de l'organisation.
    expect(within(sheet).getByText('18/12/2026 10:42 (UTC+01:00)')).toBeInTheDocument()
    expect(within(sheet).getByText('18/12 10:41:00')).toBeInTheDocument()
    expect(within(sheet).getByText(/Requête GET \/api\/slots → 500 INTERNAL_ERROR/)).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(opener).toHaveFocus()
  })

  it('tolère un contexte incomplet sans planter', async () => {
    detailResponse = detail({ context: { recentErrors: 'pas une liste', viewport: { width: 'x' }, eventId: 'pas-un-uuid' } })
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    await user.click(await screen.findByRole('button', { name: /^Problème · Alice Martin/ }))

    const sheet = await screen.findByRole('dialog', { name: 'Problème · Alice Martin' })
    expect(await within(sheet).findByText("Aucune erreur relevée avant l'envoi.")).toBeInTheDocument()
    expect(within(sheet).queryByRole('link', { name: "Ouvrir l'événement" })).toBeNull()
    expect(within(sheet).getAllByText('—').length).toBeGreaterThan(5)
  })

  it('enregistre le statut choisi et relit la liste', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    await user.click(await screen.findByRole('button', { name: /^Problème · Alice Martin/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Problème · Alice Martin' })
    const listCallsBefore = apiGet.mock.calls.filter(([url]) => url === '/admin/feedback').length

    await user.click(await within(sheet).findByRole('combobox', { name: 'Statut' }))
    await user.click(await screen.findByRole('option', { name: 'Traité' }))

    await waitFor(() => expect(apiPatch).toHaveBeenCalledWith('/admin/feedback/f-new', { status: 'closed' }))
    await waitFor(() => expect(within(sheet).getByRole('combobox', { name: 'Statut' })).toHaveTextContent('Traité'))
    expect(within(sheet).getByText(/traité le 18\/12\/2026 11:00/)).toBeInTheDocument()
    await waitFor(() =>
      expect(apiGet.mock.calls.filter(([url]) => url === '/admin/feedback').length).toBeGreaterThan(listCallsBefore),
    )
  })

  it('garde le statut et le dit quand son enregistrement échoue', async () => {
    patchFailure = axiosError(500)
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    await user.click(await screen.findByRole('button', { name: /^Problème · Alice Martin/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Problème · Alice Martin' })

    await user.click(await within(sheet).findByRole('combobox', { name: 'Statut' }))
    await user.click(await screen.findByRole('option', { name: 'Traité' }))

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Le statut n'a pas été modifié : le retour garde son statut précédent. Réessayez."),
    )
    expect(within(sheet).getByRole('combobox', { name: 'Statut' })).toHaveTextContent('Nouveau')
  })

  it('ferme le panneau d’un retour disparu et relit la liste, sans inviter à recharger', async () => {
    patchFailure = axiosError(404, 'FEEDBACK_NOT_FOUND')
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    await user.click(await screen.findByRole('button', { name: /^Problème · Alice Martin/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Problème · Alice Martin' })
    const listCallsBefore = apiGet.mock.calls.filter(([url]) => url === '/admin/feedback').length

    await user.click(await within(sheet).findByRole('combobox', { name: 'Statut' }))
    await user.click(await screen.findByRole('option', { name: 'Traité' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(toastError).toHaveBeenCalledWith(
      "Ce retour n'existe plus : son auteur a été supprimé entre-temps. La liste est à jour.",
    )
    await waitFor(() =>
      expect(apiGet.mock.calls.filter(([url]) => url === '/admin/feedback').length).toBeGreaterThan(listCallsBefore),
    )
  })

  it('affiche une bannière quand le détail ne se charge pas', async () => {
    detailResponse = 'error'
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    await user.click(await screen.findByRole('button', { name: /^Problème · Alice Martin/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Problème · Alice Martin' })
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(
      "Le retour n'a pas pu être chargé. Rien n'a été modifié : fermez le panneau et réessayez.",
    )
  })

  it('ouvre au clic sur la ligne et rend le focus au bouton de date de cette ligne', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    renderPage()
    const row = await screen.findByRole('row', { name: /18\/12\/2026 10:42/ })
    await user.click(within(row).getAllByRole('cell')[3])

    await screen.findByRole('dialog', { name: 'Problème · Alice Martin' })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(within(row).getByRole('button', { name: /^Problème · Alice Martin/ })).toHaveFocus()
  })

  describe('transmission à l’équipe TimePick', () => {
    async function openSheet() {
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      renderPage()
      await user.click(await screen.findByRole('button', { name: /^Problème · Alice Martin/ }))
      const sheet = await screen.findByRole('dialog', { name: 'Problème · Alice Martin' })
      await within(sheet).findByRole('combobox', { name: 'Statut' })
      return { user, sheet }
    }

    it('transmis : étiquette avec le numéro, sans « Réessayer »', async () => {
      forwardingConfigured = true
      detailResponse = detail({ forwardStatus: 'sent', forwardNumber: 12 })
      const { sheet } = await openSheet()
      expect(within(sheet).getByText("Transmis à l'équipe TimePick · n° 12")).toBeInTheDocument()
      expect(within(sheet).queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument()
    })

    it('non transmis (question, transfert éteint à la réception) : rien d’affiché', async () => {
      forwardingConfigured = true
      const { sheet } = await openSheet()
      expect(within(sheet).queryByText(/Transmis|Transmission|Échec de la transmission/)).not.toBeInTheDocument()
    })

    it('échec, transfert non configuré : étiquette sans « Réessayer »', async () => {
      detailResponse = detail({ forwardStatus: 'failed' })
      const { sheet } = await openSheet()
      expect(within(sheet).getByText('Échec de la transmission')).toBeInTheDocument()
      expect(within(sheet).queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument()
    })

    it('« Réessayer » relance la transmission et affiche le nouvel état', async () => {
      forwardingConfigured = true
      detailResponse = detail({ forwardStatus: 'failed' })
      apiPost.mockResolvedValue({ data: { data: detail({ forwardStatus: 'sent', forwardNumber: 13 }) } })
      const { user, sheet } = await openSheet()

      await user.click(await within(sheet).findByRole('button', { name: 'Réessayer' }))

      expect(apiPost).toHaveBeenCalledWith('/admin/feedback/f-new/forward')
      expect(await within(sheet).findByText("Transmis à l'équipe TimePick · n° 13")).toBeInTheDocument()
      expect(toastSuccess).toHaveBeenCalledWith("Retour transmis à l'équipe TimePick.")
    })

    it.each([
      ['échoue encore', 'failed', 'error', 'La transmission a de nouveau échoué. Le retour est conservé : réessayez plus tard.'],
      ['n’aboutit pas encore', 'pending', 'info', "La transmission n'a pas encore abouti. Le retour est conservé : de nouveaux essais auront lieu automatiquement."],
      ['est déjà en cours ailleurs', 'sending', 'info', 'Une transmission de ce retour est déjà en cours.'],
    ] as const)('nouvel essai qui %s : message dédié', async (_label, status, kind, text) => {
      forwardingConfigured = true
      detailResponse = detail({ forwardStatus: 'failed' })
      apiPost.mockResolvedValue({ data: { data: detail({ forwardStatus: status }) } })
      const { user, sheet } = await openSheet()

      await user.click(await within(sheet).findByRole('button', { name: 'Réessayer' }))

      await waitFor(() => expect(kind === 'error' ? toastError : toastInfo).toHaveBeenCalledWith(text))
    })

    it('retour disparu entre-temps : panneau fermé, message propre au retour disparu', async () => {
      forwardingConfigured = true
      detailResponse = detail({ forwardStatus: 'failed' })
      apiPost.mockRejectedValue(axiosError(404, 'FEEDBACK_NOT_FOUND'))
      const { user, sheet } = await openSheet()

      await user.click(await within(sheet).findByRole('button', { name: 'Réessayer' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(toastError).toHaveBeenCalledWith(
        "Ce retour n'existe plus : son auteur a été supprimé entre-temps. La liste est à jour.",
      )
    })

    it('refus du serveur : son message, le panneau reste ouvert', async () => {
      forwardingConfigured = true
      detailResponse = detail({ forwardStatus: 'pending' })
      apiPost.mockRejectedValue(axiosError(429, 'FEEDBACK_FORWARD_RATE_LIMITED'))
      const { user, sheet } = await openSheet()

      await user.click(await within(sheet).findByRole('button', { name: 'Réessayer' }))

      await waitFor(() => expect(toastError).toHaveBeenCalledWith('message du serveur'))
      expect(screen.getByRole('dialog', { name: 'Problème · Alice Martin' })).toBeInTheDocument()
      expect(within(sheet).getByText('Transmission en attente')).toBeInTheDocument()
    })
  })

  it('dit quand aucun retour n’a été reçu', async () => {
    listResponse = []
    renderPage()
    expect(await screen.findByText('Aucun retour pour le moment.')).toBeInTheDocument()
  })

  it('propose de signaler le problème quand la liste ne se charge pas', async () => {
    listResponse = 'error'
    renderPage()
    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent("Les retours n'ont pas pu être chargés. Rien n'a été modifié : rechargez la page.")
    expect(within(banner).getByRole('button', { name: 'Signaler ce problème' })).toBeInTheDocument()
  })
})
