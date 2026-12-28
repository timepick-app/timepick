import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { SharingChoice, SharingSettings } from '@timepick/shared'

const { toastSuccess, toastInfo, logout, revoke } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  logout: vi.fn(),
  revoke: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, info: toastInfo, error: vi.fn() } }))
vi.mock('@/services/api', () => ({ default: { get: vi.fn(), put: vi.fn() } }))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ logout }) }))
vi.mock('@/hooks/useBrandName', () => ({ useBrandName: () => 'École test' }))
vi.mock('@/services/auth.service', () => ({ revokeSessionOnServer: revoke }))

import api from '@/services/api'
import { PUBLIC_CONFIG_QUERY_KEY } from '@/hooks/usePublicConfig'
import { SHARING_QUERY_KEY } from '@/hooks/useSharingSettings'
import { SETUP_HANDOFF_STATE } from '@/lib/setupHandoff'
import { SharingGate } from '../SharingGate'

const apiGet = vi.mocked(api.get)
const apiPut = vi.mocked(api.put)

const settings = (answer: SharingChoice['answer'], currentVersion = 1): SharingSettings => ({
  choices: [{ purpose: 'feedback', currentVersion, answer, transmission: answer?.granted ? 'active' : 'off' }],
  errorsToOperator: false,
  unerasableFeedbackIds: [],
})
const answered = (granted: boolean, version = 1) =>
  ({ granted, version, answeredAt: '2026-12-23T09:00:00Z', answeredBy: null }) as const
const reply = (value: SharingSettings) => ({ data: { data: value } })
const refusal = (code: string) => ({
  isAxiosError: true,
  response: { status: 409, data: { error: { code, message: 'message du serveur' } } },
})

function setup(state?: unknown) {
  const user = userEvent.setup()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[{ pathname: '/admin/users', state }]}>
        <SharingGate>
          <p>Page demandée</p>
        </SharingGate>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { user, queryClient }
}
const yes = () => screen.findByRole('radio', { name: 'Oui, les transmettre' })
const no = () => screen.findByRole('radio', { name: 'Non, ne pas les transmettre' })
const save = () => screen.getByRole('button', { name: 'Enregistrer mon choix' })

describe('SharingGate — écran « Aider à améliorer TimePick »', () => {
  beforeEach(() => {
    for (const mock of [apiGet, apiPut, toastSuccess, toastInfo, logout, revoke]) mock.mockReset()
  })

  it('lecture en cours : « Chargement… », jamais la page demandée', () => {
    apiGet.mockReturnValue(new Promise(() => {}))
    setup()
    expect(screen.getByRole('status')).toHaveTextContent('Chargement…')
    expect(screen.queryByText('Page demandée')).not.toBeInTheDocument()
  })

  it.each([['accord', true], ['refus', false]])('%s déjà enregistré : page demandée', async (_label, granted) => {
    apiGet.mockResolvedValue(reply(settings(answered(granted))))
    setup()
    expect(await screen.findByText('Page demandée')).toBeInTheDocument()
  })

  it('accord illisible : page demandée, et une relecture ultérieure ne la remplace pas', async () => {
    apiGet.mockRejectedValueOnce(new Error('500'))
    const { queryClient } = setup()
    expect(await screen.findByText('Page demandée')).toBeInTheDocument()

    apiGet.mockResolvedValue(reply(settings(null)))
    await queryClient.refetchQueries({ queryKey: SHARING_QUERY_KEY })
    expect(screen.getByText('Page demandée')).toBeInTheDocument()
  })

  it('aucune réponse : écran, titre focalisé, rien choisi d’avance, enregistrer le refus ouvre la page', async () => {
    apiGet.mockResolvedValue(reply(settings(null)))
    apiPut.mockResolvedValue(reply(settings(answered(false))))
    const { user } = setup()
    expect(await yes()).not.toBeChecked()
    expect(await no()).not.toBeChecked()
    expect(screen.getByRole('heading', { level: 1, name: 'Aider à améliorer TimePick' })).toHaveFocus()
    expect(document.title).toBe('Aider à améliorer TimePick - École test')
    expect(
      screen.getByRole('radiogroup', { name: 'Lui transmettre les problèmes et les idées de vos membres ?' }),
    ).toHaveAccessibleDescription(/y compris les noms cités.*En France, jusqu'à la fin du traitement, 12 mois au plus/)
    expect(screen.queryByText('Page demandée')).not.toBeInTheDocument()
    expect(screen.queryByText(/ont changé/)).not.toBeInTheDocument()
    expect(save()).toBeDisabled()
    expect(save()).toHaveAccessibleDescription('Choisissez une réponse pour continuer.')

    await user.click(await no())
    expect(screen.queryByText('Choisissez une réponse pour continuer.')).not.toBeInTheDocument()
    await user.click(save())
    expect(apiPut).toHaveBeenCalledWith('/admin/settings/sharing', {
      origin: 'screen',
      answers: { feedback: { granted: false, version: 1 } },
    })
    expect(await screen.findByText('Page demandée')).toBeInTheDocument()
    expect(toastSuccess).toHaveBeenCalledWith(
      "Choix enregistré : les problèmes et les idées de vos membres ne sont pas transmis à l'équipe TimePick.",
    )
  })

  it('conditions changées depuis la réponse : reposée sans rien cocher, avec l’explication', async () => {
    apiGet.mockResolvedValue(reply(settings(answered(true), 2)))
    setup()
    expect(await yes()).not.toBeChecked()
    expect(screen.getByText(/Les conditions de transmission ont changé/)).toBeInTheDocument()
  })

  it('accord : enregistré, puis confirmé', async () => {
    apiGet.mockResolvedValue(reply(settings(null)))
    apiPut.mockResolvedValue(reply(settings(answered(true))))
    const { user, queryClient } = setup()
    queryClient.setQueryData(PUBLIC_CONFIG_QUERY_KEY, { sentryDsn: null, errorTracking: 'off', errorCopies: false, feedbackForwarding: 'off' })
    await user.click(await yes())
    await user.click(save())
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(
        "Choix enregistré : les problèmes et les idées de vos membres seront transmis à l'équipe TimePick.",
      ),
    )
    expect(apiPut.mock.calls[0][1]).toMatchObject({ answers: { feedback: { granted: true } } })
    expect(toastInfo).not.toHaveBeenCalled()
    // « Réessayer » et la page Confidentialité lisent la configuration publique.
    expect(queryClient.getQueryState(PUBLIC_CONFIG_QUERY_KEY)?.isInvalidated).toBe(true)
  })

  it('retours déjà répondus : seules les erreurs sont demandées et envoyées, l’autre réponse est rappelée', async () => {
    const pending = settings(answered(true))
    pending.choices.push({ purpose: 'errors', currentVersion: 1, answer: null, transmission: 'off' })
    apiGet.mockResolvedValue(reply(pending))
    apiPut.mockResolvedValue(reply(settings(answered(true))))
    const { user } = setup()
    expect(await screen.findAllByRole('radiogroup')).toHaveLength(1)
    expect(
      screen.getByRole('radiogroup', { name: "Lui transmettre les erreurs techniques de l'application ?" }),
    ).toHaveAccessibleDescription(/En France, 30 jours/)
    expect(screen.getByText('Déjà choisi : transmettre les problèmes et les idées de vos membres (oui).')).toBeInTheDocument()
    await user.click(await yes())
    await user.click(save())
    expect(apiPut).toHaveBeenCalledWith('/admin/settings/sharing', {
      origin: 'screen',
      answers: { errors: { granted: true, version: 1 } },
    })
  })

  it('première installation : deux questions, les deux réponses exigées', async () => {
    const pending = settings(null)
    pending.choices.push({ purpose: 'errors', currentVersion: 1, answer: null, transmission: 'off' })
    apiGet.mockResolvedValue(reply(pending))
    apiPut.mockResolvedValue(reply(settings(answered(true))))
    const { user } = setup()
    const [feedback, errors] = await screen.findAllByRole('radiogroup')
    const saveBoth = screen.getByRole('button', { name: 'Enregistrer mes choix' })
    await user.click(within(feedback).getByRole('radio', { name: 'Oui, les transmettre' }))
    expect(saveBoth).toBeDisabled()
    expect(saveBoth).toHaveAccessibleDescription('Répondez aux deux questions pour continuer.')
    await user.click(within(errors).getByRole('radio', { name: 'Non, ne pas les transmettre' }))
    await user.click(saveBoth)
    expect(apiPut.mock.calls[0][1]).toMatchObject({ answers: { feedback: { granted: true }, errors: { granted: false } } })
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Choix enregistrés.'))
  })

  it('après l’installation : l’écran est la dernière étape de l’assistant, clé générée comprise', async () => {
    apiGet.mockImplementation(async (url) =>
      url === '/admin/encryption-key' ? { data: { data: { source: 'file' } } } : reply(settings(null)),
    )
    setup(SETUP_HANDOFF_STATE)
    const progress = await screen.findByRole('navigation', { name: "Étapes d'installation" })
    expect(within(progress).getAllByRole('listitem')).toHaveLength(5)
    expect(screen.getByRole('heading', { level: 1, name: 'Aider à améliorer TimePick' })).toHaveFocus()
  })

  it('après l’installation, source de la clé illisible : la question est posée quand même', async () => {
    apiGet.mockImplementation(async (url) => {
      if (url === '/admin/encryption-key') throw new Error('500')
      return reply(settings(null))
    })
    setup(SETUP_HANDOFF_STATE)
    expect(await yes()).not.toBeChecked()
  })

  it('hors installation : aucune étape affichée', async () => {
    apiGet.mockResolvedValue(reply(settings(null)))
    setup()
    await yes()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(apiGet).not.toHaveBeenCalledWith('/admin/encryption-key')
  })

  it('texte plus récent que la réponse : choix redemandé, ancienne réponse non reprise', async () => {
    apiGet.mockResolvedValue(reply(settings(answered(true, 1), 2)))
    setup()
    expect(await yes()).not.toBeChecked()
  })

  it('échec d’enregistrement : bannière, choix conservé', async () => {
    apiGet.mockResolvedValue(reply(settings(null)))
    apiPut.mockRejectedValue(new Error('boom'))
    const { user } = setup()
    await user.click(await yes())
    await user.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent("Votre choix n'a pas été enregistré.")
    expect(await yes()).toBeChecked()
    expect(save()).toBeEnabled()
  })

  it('un autre administrateur a répondu : l’écran se ferme et le dit', async () => {
    apiGet.mockResolvedValue(reply(settings(null)))
    apiPut.mockRejectedValue(refusal('SHARING_ALREADY_ANSWERED'))
    const { user } = setup()
    await user.click(await no())
    await user.click(save())
    expect(await screen.findByText('Page demandée')).toBeInTheDocument()
    expect(toastInfo).toHaveBeenCalledWith('message du serveur')
  })

  it('réponse d’un autre administrateur vue par une relecture : l’écran se ferme et le dit, une seule fois', async () => {
    apiGet.mockResolvedValue(reply(settings(null)))
    const { queryClient } = setup()
    await yes()
    apiGet.mockResolvedValue(reply(settings(answered(true))))
    await act(() => queryClient.refetchQueries({ queryKey: SHARING_QUERY_KEY }))
    expect(await screen.findByText('Page demandée')).toBeInTheDocument()
    expect(toastInfo).toHaveBeenCalledTimes(1)
    expect(toastInfo).toHaveBeenCalledWith(expect.stringContaining('Un autre administrateur vient de répondre'))
  })

  it('« Se déconnecter » : session révoquée au serveur avant la déconnexion locale', async () => {
    apiGet.mockResolvedValue(reply(settings(null)))
    const { user } = setup()
    await yes()
    await user.click(screen.getByRole('button', { name: 'Se déconnecter' }))
    expect(revoke).toHaveBeenCalledTimes(1)
    expect(logout).toHaveBeenCalledTimes(1)
    expect(revoke.mock.invocationCallOrder[0]).toBeLessThan(logout.mock.invocationCallOrder[0])
    expect(apiPut).not.toHaveBeenCalled()
  })

  it('texte changé depuis l’affichage : message du serveur, l’écran reste', async () => {
    apiGet.mockResolvedValue(reply(settings(null)))
    apiPut.mockRejectedValue(refusal('SHARING_VERSION_OUTDATED'))
    const { user } = setup()
    await user.click(await no())
    await user.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent('message du serveur')
    expect(screen.queryByText('Page demandée')).not.toBeInTheDocument()
  })
})
