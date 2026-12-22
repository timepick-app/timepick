import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const responses = vi.hoisted(() => ({
  name: 'Chorale du Marais',
  sentryDsn: null as string | null,
  feedbackForwarding: false,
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
    return { sentryDsn: responses.sentryDsn, feedbackForwarding: responses.feedbackForwarding }
  },
}))

import { PrivacyPage } from '../PrivacyPage'

function renderPage(overrides: Partial<typeof responses>) {
  Object.assign(
    responses,
    { name: 'Chorale du Marais', sentryDsn: null, feedbackForwarding: false, configFails: false, configFailuresLeft: 0 },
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

  it("décrit le suivi des erreurs seulement s'il est activé", async () => {
    const { unmount } = renderPage({ sentryDsn: 'https://key@errors.example/1' })
    expect(await screen.findByRole('heading', { name: 'Suivi des erreurs' })).toBeInTheDocument()
    unmount()

    renderPage({ sentryDsn: null })
    await screen.findAllByText('Chorale du Marais')
    expect(screen.queryByRole('heading', { name: 'Suivi des erreurs' })).not.toBeInTheDocument()
  })

  it('transmission activée : section dédiée, destinataires et durée complétés', async () => {
    renderPage({ feedbackForwarding: true })

    expect(await screen.findByRole('heading', { name: "Transmission à l'équipe technique" })).toBeInTheDocument()
    expect(screen.getByText(/GitHub, Inc\., hébergé aux États-Unis/)).toBeInTheDocument()
    expect(screen.getByText(/aussi lus par l'équipe technique de l'application/)).toBeInTheDocument()
    expect(screen.getByText(/La copie transmise à l'équipe technique est effacée une fois le message traité/)).toBeInTheDocument()
  })

  it('coupure d’un instant à la première lecture : la section apparaît au second essai', async () => {
    renderPage({ feedbackForwarding: true, configFailuresLeft: 1 })

    expect(
      await screen.findByRole('heading', { name: "Transmission à l'équipe technique" }, { timeout: 3000 }),
    ).toBeInTheDocument()
  })

  it.each([
    ['désactivée', { feedbackForwarding: false }],
    ['configuration injoignable', { configFails: true }],
  ])('transmission %s : aucune mention de l’équipe technique', async (_label, overrides) => {
    renderPage(overrides)
    await screen.findAllByText('Chorale du Marais')

    expect(screen.queryByRole('heading', { name: "Transmission à l'équipe technique" })).not.toBeInTheDocument()
    expect(screen.queryByText(/équipe technique/)).not.toBeInTheDocument()
  })
})
