import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { FEEDBACK_MESSAGE_MAX, type FeedbackForwarding } from '@timepick/shared'

const { toastSuccess, toastError } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: toastError } }))
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }))
vi.mock('@/services/api', () => ({ default: { post: vi.fn() } }))
const config = vi.hoisted(() => ({ feedbackForwarding: 'off' as FeedbackForwarding, ready: Promise.resolve() }))
vi.mock('@/services/public-config.service', () => ({
  getPublicConfig: async () => {
    await config.ready
    return { sentryDsn: null, feedbackForwarding: config.feedbackForwarding }
  },
}))

import api from '@/services/api'
import { FeedbackHost } from '../FeedbackHost'
import { recordRuntimeError } from '@/lib/recentErrors'
import { openFeedback } from '../feedbackLauncher'

const apiPost = vi.mocked(api.post)

function setup() {
  const user = userEvent.setup()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <button onClick={() => openFeedback()}>Ouvrir</button>
      <button onClick={() => openFeedback({ type: 'bug' })}>Depuis une erreur</button>
      <FeedbackHost />
    </QueryClientProvider>,
  )
  return user
}

const send = () => screen.getByRole('button', { name: 'Envoyer' })

describe('FeedbackHost — fenêtre de signalement', () => {
  beforeEach(() => {
    apiPost.mockReset()
    toastSuccess.mockReset()
    toastError.mockReset()
    config.feedbackForwarding = 'off'
    config.ready = Promise.resolve()
  })

  it("transmission activée : annonce l'équipe TimePick, le lieu et l'effacement", async () => {
    config.feedbackForwarding = 'active'
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))

    const dialog = screen.getByRole('dialog', { name: 'Envoyer un retour' })
    expect(
      await within(dialog).findByText(/Les problèmes et les idées sont aussi transmis à l'équipe TimePick, qui développe l'application ; les questions restent dans votre organisation\./),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(/La copie transmise, sans votre nom ni votre e-mail, est gardée sur le serveur de l'équipe TimePick, en France\. Elle est effacée une fois traitée, 12 mois au plus/),
    ).toBeInTheDocument()
  })

  it("transmission désactivée : aucune mention de l'équipe TimePick", async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))

    const dialog = screen.getByRole('dialog', { name: 'Envoyer un retour' })
    expect(within(dialog).getByText(/votre message sera lu par l'équipe de votre organisation\./)).toBeInTheDocument()
    expect(within(dialog).queryByText(/équipe TimePick/)).not.toBeInTheDocument()
  })

  it('retour transmis selon le serveur : remerciement qui annonce la copie à l’équipe TimePick', async () => {
    apiPost.mockResolvedValue({ data: { data: { id: 'f1', acknowledgementSent: true, forwarded: true } } })
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
    await user.click(screen.getByRole('radio', { name: 'Quelque chose ne marche pas' }))
    await user.type(screen.getByRole('textbox'), 'Le bouton ne répond pas')
    await user.click(send())

    expect(toastSuccess).toHaveBeenCalledWith(
      "Merci, votre message a été reçu. Une copie sans votre nom ni votre e-mail est transmise à l'équipe TimePick. Vous recevrez aussi votre message par e-mail.",
    )
  })

  it("accord changé depuis le chargement de l'onglet : relu à l'ouverture, l'envoi porte ce qui était affiché", async () => {
    apiPost.mockResolvedValue({ data: { data: { id: 'f1', acknowledgementSent: true, forwarded: true } } })
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
    expect(within(screen.getByRole('dialog')).queryByText(/équipe TimePick/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Annuler' }))

    config.feedbackForwarding = 'active'
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
    await within(screen.getByRole('dialog')).findByText(/sont aussi transmis à l'équipe TimePick/)
    await user.click(screen.getByRole('radio', { name: "J'ai une idée" }))
    await user.type(screen.getByRole('textbox'), 'Un export')
    await user.click(send())
    expect(apiPost).toHaveBeenCalledWith('/me/feedback', expect.objectContaining({ forwardingAnnounced: true }))
  })

  it("relecture lente : une saisie commencée sans annonce ne devient pas transmise, la réouverture l'annonce", async () => {
    let answer = () => {}
    config.ready = new Promise((resolve) => (answer = resolve))
    config.feedbackForwarding = 'active'
    apiPost.mockResolvedValue({ data: { data: { id: 'f1', acknowledgementSent: true, forwarded: false } } })
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
    await user.click(screen.getByRole('radio', { name: "J'ai une idée" }))
    await act(async () => {
      answer()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await user.type(screen.getByRole('textbox'), 'Un export')
    expect(within(screen.getByRole('dialog')).queryByText(/équipe TimePick/)).not.toBeInTheDocument()
    await user.click(send())
    expect(apiPost).toHaveBeenCalledWith('/me/feedback', expect.objectContaining({ forwardingAnnounced: false }))

    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
    expect(within(screen.getByRole('dialog')).getByText(/sont aussi transmis à l'équipe TimePick/)).toBeInTheDocument()
  })

  it("nomme la condition qui bloque l'envoi, le type d'abord puis le message", async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))

    expect(screen.getByRole('dialog', { name: 'Envoyer un retour' })).toBeInTheDocument()
    expect(send()).toBeDisabled()
    expect(send()).toHaveAccessibleDescription("Choisissez le type de message pour l'envoyer.")

    await user.click(screen.getByRole('radio', { name: "J'ai une idée" }))
    expect(screen.getByRole('textbox', { name: 'Quelle est votre idée ?' })).toBeInTheDocument()
    expect(send()).toHaveAccessibleDescription("Écrivez votre message pour l'envoyer.")

    // Des blancs seuls ne font pas un message.
    await user.type(screen.getByRole('textbox'), '   ')
    expect(send()).toBeDisabled()
  })

  it('libellé du message propre à chaque type', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))

    await user.click(screen.getByRole('radio', { name: 'Quelque chose ne marche pas' }))
    expect(screen.getByRole('textbox', { name: "Que s'est-il passé ?" })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: "Je n'arrive pas à faire quelque chose" }))
    expect(screen.getByRole('textbox', { name: "Qu'essayiez-vous de faire ?" })).toBeInTheDocument()
    expect(screen.getByRole('textbox')).toHaveAttribute('maxLength', String(FEEDBACK_MESSAGE_MAX))
  })

  it('envoie type, message nettoyé et contexte sans query string, puis annonce la copie par e-mail', async () => {
    window.history.pushState({}, '', '/me/events/0b6a1f9e-3c1d-4f2a-9b7e-2d4c6e8f0a1b?token=secret#x')
    recordRuntimeError('window', new Error('panne avant le signalement'))
    apiPost.mockResolvedValue({ data: { data: { id: 'f1', acknowledgementSent: true } } })
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
    await user.click(screen.getByRole('radio', { name: "J'ai une idée" }))
    await user.type(screen.getByRole('textbox'), '  Un export  ')
    await user.click(send())

    expect(apiPost).toHaveBeenCalledWith(
      '/me/feedback',
      expect.objectContaining({
        type: 'idea',
        message: 'Un export',
        forwardingAnnounced: false,
        context: expect.objectContaining({
          path: '/me/events/0b6a1f9e-3c1d-4f2a-9b7e-2d4c6e8f0a1b',
          eventId: '0b6a1f9e-3c1d-4f2a-9b7e-2d4c6e8f0a1b',
          recentErrors: [expect.objectContaining({ kind: 'window', message: 'Error: panne avant le signalement' })],
        }),
      }),
    )
    expect(apiPost.mock.calls[0][1]).not.toHaveProperty('context.role')
    expect(toastSuccess).toHaveBeenCalledWith(
      "Merci, votre message a été transmis à l'équipe de votre organisation. Vous recevrez aussi votre message par e-mail.",
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Saisie vidée après un envoi réussi.
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
    expect(screen.getByRole('textbox')).toHaveValue('')
    window.history.pushState({}, '', '/')
  })

  it("n'annonce pas de copie quand l'accusé de réception n'est pas parti", async () => {
    apiPost.mockResolvedValue({ data: { data: { id: 'f1', acknowledgementSent: false } } })
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
    await user.click(screen.getByRole('radio', { name: "J'ai une idée" }))
    await user.type(screen.getByRole('textbox'), 'Un export')
    await user.click(send())

    expect(toastSuccess).toHaveBeenCalledWith("Merci, votre message a été transmis à l'équipe de votre organisation.")
  })

  it("garde le message à l'écran quand l'envoi échoue", async () => {
    apiPost.mockRejectedValue(new Error('boom'))
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
    await user.click(screen.getByRole('radio', { name: "J'ai une idée" }))
    await user.type(screen.getByRole('textbox'), 'Un export')
    await user.click(send())

    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent(
      "L'envoi a échoué. Votre message est toujours à l'écran, réessayez.",
    )
    expect(toastError).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox')).toHaveValue('Un export')
    expect(send()).toBeEnabled()

    // Le prochain essai efface l'échec précédent.
    apiPost.mockResolvedValue({ data: { data: { id: 'f1', acknowledgementSent: false } } })
    await user.click(send())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it("sans réponse du serveur, n'affirme rien et renvoie à la copie par e-mail", async () => {
    apiPost.mockRejectedValue(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }))
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
    await user.click(screen.getByRole('radio', { name: "J'ai une idée" }))
    await user.type(screen.getByRole('textbox'), 'Un export')
    await user.click(send())

    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent(
      "Le serveur n'a pas répondu. Votre message est toujours à l'écran ; s'il est déjà parti, vous en recevrez la copie par e-mail.",
    )
    expect(screen.getByRole('textbox')).toHaveValue('Un export')
  })

  it('garde la saisie après une fermeture et rend le focus à l’ouvreur', async () => {
    const user = setup()
    const opener = screen.getByRole('button', { name: 'Ouvrir' })
    await user.click(opener)
    await user.click(screen.getByRole('radio', { name: "J'ai une idée" }))
    await user.type(screen.getByRole('textbox'), 'Brouillon')
    await user.click(screen.getByRole('button', { name: 'Annuler' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
    await user.click(opener)
    expect(screen.getByRole('radio', { name: "J'ai une idée" })).toBeChecked()
    expect(screen.getByRole('textbox')).toHaveValue('Brouillon')
  })

  it("présélectionne « Quelque chose ne marche pas » depuis une erreur, sans écraser un brouillon", async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Depuis une erreur' }))
    expect(screen.getByRole('radio', { name: 'Quelque chose ne marche pas' })).toBeChecked()
    // Type déjà choisi : le focus va au message.
    expect(screen.getByRole('textbox', { name: "Que s'est-il passé ?" })).toHaveFocus()

    await user.click(screen.getByRole('radio', { name: "J'ai une idée" }))
    await user.type(screen.getByRole('textbox'), 'Une idée')
    await user.click(screen.getByRole('button', { name: 'Annuler' }))
    await user.click(screen.getByRole('button', { name: 'Depuis une erreur' }))
    expect(screen.getByRole('radio', { name: "J'ai une idée" })).toBeChecked()
  })

  it('présélectionne le type sur un message écrit sans type choisi', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
    await user.type(screen.getByRole('textbox'), 'Écrit avant de choisir')
    await user.click(screen.getByRole('button', { name: 'Annuler' }))
    await user.click(screen.getByRole('button', { name: 'Depuis une erreur' }))

    expect(screen.getByRole('radio', { name: 'Quelque chose ne marche pas' })).toBeChecked()
    expect(screen.getByRole('textbox')).toHaveValue('Écrit avant de choisir')
  })

  it("attend la fermeture d'un menu avant de s'ouvrir : jamais deux surcouches", async () => {
    // Timers simulés : un tick de 0 ms suffit, ce qui exclut le repli `OVERLAY_WAIT_MS`
    // et ne dépend pas de l'ordre des timers réels (instable sur un runner chargé).
    vi.useFakeTimers()
    try {
      setup()
      const menu = document.createElement('div')
      menu.setAttribute('role', 'menu')
      document.body.appendChild(menu)

      act(() => openFeedback())
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

      // Retrait du menu (observer en microtâche), puis le tick de restitution du focus par Radix.
      await act(async () => {
        menu.remove()
        await Promise.resolve()
        vi.advanceTimersByTime(0)
      })
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
