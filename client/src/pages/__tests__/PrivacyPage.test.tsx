import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ErrorTracking, FeedbackForwarding } from '@timepick/shared'

const responses = vi.hoisted(() => ({
  name: 'Chorale du Marais',
  errorTracking: 'off' as ErrorTracking,
  errorCopies: false,
  feedbackForwarding: 'off' as FeedbackForwarding,
  configFails: false,
  /** Échecs à produire avant de répondre (coupure d'un instant). */
  configFailuresLeft: 0,
}))
vi.mock('@/services/organization.service', () => ({
  getPublicOrganization: async () => ({ name: responses.name, logo: null, description: '', homepageFacade: true, timezone: 'Europe/Paris' }),
}))
vi.mock('@/services/public-config.service', () => ({
  getPublicConfig: async () => {
    if (responses.configFails) throw new Error('injoignable')
    if (responses.configFailuresLeft > 0) {
      responses.configFailuresLeft--
      throw new Error('coupure')
    }
    return { sentryDsn: null, errorTracking: responses.errorTracking, errorCopies: responses.errorCopies, feedbackForwarding: responses.feedbackForwarding }
  },
}))

import { PrivacyPage } from '../PrivacyPage'

function renderPage(overrides: Partial<typeof responses>) {
  Object.assign(
    responses,
    { name: 'Chorale du Marais', errorTracking: 'off', errorCopies: false, feedbackForwarding: 'off', configFails: false, configFailuresLeft: 0 },
    overrides,
  )
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <PrivacyPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('PrivacyPage — /confidentialite', () => {
  it("nomme l'organisation responsable", async () => {
    renderPage({})

    expect(await screen.findAllByText('Chorale du Marais')).not.toHaveLength(0)
    expect(screen.getByRole('heading', { level: 1, name: 'Confidentialité' })).toBeInTheDocument()
  })

  it('sans nom configuré, parle de « l’organisation qui vous a invité »', async () => {
    renderPage({ name: '  ' })

    expect(await screen.findByText(/L'organisation qui vous a invité est responsable/)).toBeInTheDocument()
  })

  it("suivi des erreurs propre à l'exploitant : décrit, sans citer l'équipe TimePick", async () => {
    renderPage({ errorTracking: 'operator' })
    expect(await screen.findByRole('heading', { name: 'Suivi des erreurs' })).toBeInTheDocument()
    expect(screen.getByText(/sont transmises à un service de suivi d'erreurs : message/)).toBeInTheDocument()
    expect(screen.queryByText(/équipe TimePick|Jensen Siu/)).not.toBeInTheDocument()
  })

  it("erreurs transmises à l'équipe TimePick : destinataire et durée annoncés", async () => {
    renderPage({ errorTracking: 'timepick' })
    expect(await screen.findByText(/sont transmises à l'équipe TimePick, qui développe l'application : message/)).toHaveTextContent(
      /peut parfois contenir un nom.*Elle garde les erreurs 30 jours, sur son serveur en France\./,
    )
    expect(screen.getByText(/erreurs techniques de l'application sont transmises à l'équipe TimePick/)).toBeInTheDocument()
  })

  it('erreurs arrêtées : le reste chez l’équipe TimePick est annoncé, sans nouvel envoi', async () => {
    renderPage({ errorCopies: true })
    expect(await screen.findByText(/ne transmet plus les erreurs techniques.*effacées au bout de 30 jours/)).toBeInTheDocument()
    expect(screen.queryByText(/sont transmises/)).not.toBeInTheDocument()
  })

  it("suivi propre à l'exploitant installé après un accord : les erreurs encore chez l'équipe TimePick restent annoncées", async () => {
    renderPage({ errorTracking: 'operator', errorCopies: true })
    expect(await screen.findByText(/sont transmises à un service de suivi d'erreurs/)).toBeInTheDocument()
    expect(screen.getByText(/effacées au bout de 30 jours/)).toBeInTheDocument()
  })

  it('transmission en cours : jamais annoncée arrêtée', async () => {
    renderPage({ errorTracking: 'timepick', errorCopies: true })
    expect(await screen.findByText(/sont transmises à l'équipe TimePick, qui développe l'application : message/)).toBeInTheDocument()
    expect(screen.queryByText(/ne transmet plus/)).not.toBeInTheDocument()
  })

  it('transmission activée : section dédiée, destinataires et durée complétés', async () => {
    renderPage({ feedbackForwarding: 'active' })

    expect(await screen.findByRole('heading', { name: "Transmission à l'équipe TimePick" })).toBeInTheDocument()
    expect(screen.getByText(/pas qui l'a écrit, sauf si le texte le révèle\. La copie est gardée sur le serveur de l'équipe TimePick, en France/)).toBeInTheDocument()
    expect(screen.getByText(/Jensen Siu, mainteneur de TimePick, est responsable de l'usage qu'il fait des messages que reçoit/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'son information sur les données' })).toHaveAttribute(
      'href',
      'https://retours.timepick.app/confidentialite',
    )
    expect(screen.getByText(/aussi lus par l'équipe TimePick, qui développe l'application/)).toBeInTheDocument()
    expect(screen.getByText(/est effacée une fois traitée, et au plus tard au bout de 12 mois\. Son effacement est aussi demandé automatiquement si votre compte est supprimé/)).toBeInTheDocument()
  })

  it('transmission arrêtée après des envois : la section reste, sans annoncer de nouvel envoi', async () => {
    renderPage({ feedbackForwarding: 'stopped' })

    expect(await screen.findByText(/Votre organisation ne transmet plus les nouveaux messages\./)).toBeInTheDocument()
    expect(screen.getByText(/est effacée une fois traitée/)).toBeInTheDocument()
    expect(screen.getByText(/peut encore lire les messages transmis avant l'arrêt/)).toBeInTheDocument()
    expect(screen.queryByText(/votre message est aussi transmis|aussi lus par/)).not.toBeInTheDocument()
  })

  it('coupure d’un instant à la première lecture : la section apparaît au second essai', async () => {
    renderPage({ feedbackForwarding: 'active', configFailuresLeft: 1 })

    expect(
      await screen.findByRole('heading', { name: "Transmission à l'équipe TimePick" }, { timeout: 3000 }),
    ).toBeInTheDocument()
  })

  it.each([
    ['désactivée', { feedbackForwarding: 'off' as const }],
    ['configuration injoignable', { configFails: true }],
  ])('transmission %s : aucune mention de l’équipe TimePick', async (_label, overrides) => {
    renderPage(overrides)
    await screen.findAllByText('Chorale du Marais')

    expect(screen.queryByRole('heading', { name: "Transmission à l'équipe TimePick" })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Suivi des erreurs' })).not.toBeInTheDocument()
    expect(screen.queryByText(/équipe TimePick|Jensen Siu/)).not.toBeInTheDocument()
  })
})
