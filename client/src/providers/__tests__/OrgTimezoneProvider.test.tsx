import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrgTimezoneProvider } from '../OrgTimezoneProvider'
import { getOrgTimezone } from '@/lib/orgTime'
import { getPublicOrganization, type OrganizationSettings } from '@/services/organization.service'
import { adoptOrgTimezoneInPlace, PUBLIC_ORGANIZATION_QUERY_KEY } from '@/hooks/usePublicOrganization'

vi.mock('@/services/organization.service', () => ({ getPublicOrganization: vi.fn() }))

const organization = (timezone: string): OrganizationSettings => ({
  name: 'Asso',
  logo: '',
  description: '',
  homepageFacade: true,
  timezone,
  iconVersion: '',
})

/** Enfant qui lit le fuseau pendant son rendu, comme le fera tout affichage d'heure. */
function ZoneProbe() {
  return <p>fuseau : {getOrgTimezone()}</p>
}

function renderProvider() {
  const queryClient = new QueryClient()
  render(
    <QueryClientProvider client={queryClient}>
      <OrgTimezoneProvider>
        <ZoneProbe />
      </OrgTimezoneProvider>
    </QueryClientProvider>,
  )
  return queryClient
}

describe('OrgTimezoneProvider', () => {
  const originalLocation = window.location
  const reload = vi.fn()

  beforeEach(() => {
    vi.mocked(getPublicOrganization).mockReset()
    reload.mockReset()
    Object.defineProperty(window, 'location', { writable: true, value: { reload } })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(window, 'location', { writable: true, value: originalLocation })
  })

  it("ne rend rien d'autre qu'un chargement avant de connaître le fuseau, puis le pose avant les enfants", async () => {
    const { promise, resolve } = Promise.withResolvers<OrganizationSettings>()
    vi.mocked(getPublicOrganization).mockReturnValue(promise)
    renderProvider()

    expect(screen.getByRole('status')).toHaveTextContent('Chargement…')
    expect(screen.queryByText(/fuseau :/)).not.toBeInTheDocument()

    await act(async () => resolve(organization('America/Toronto')))

    expect(await screen.findByText('fuseau : America/Toronto')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('affiche un écran d’erreur sans les enfants si le chargement échoue, puis repart sur Réessayer', async () => {
    vi.mocked(getPublicOrganization)
      .mockRejectedValueOnce(new Error('réseau'))
      .mockResolvedValueOnce(organization('Europe/Paris'))
    renderProvider()

    expect(
      await screen.findByRole('heading', { name: "Impossible de charger l'application" }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/fuseau :/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }))

    expect(await screen.findByText('fuseau : Europe/Paris')).toBeInTheDocument()
    expect(getPublicOrganization).toHaveBeenCalledTimes(2)
  })

  it('refuse un fuseau inconnu du navigateur au lieu de retomber sur un défaut', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(getPublicOrganization).mockResolvedValue(organization('Mars/Olympus'))
    renderProvider()

    expect(
      await screen.findByRole('heading', { name: "Impossible de charger l'application" }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/fuseau :/)).not.toBeInTheDocument()
  })

  it('affiche l’écran d’erreur, annoncé comme alerte, si la réponse ne porte pas de fuseau', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { timezone: _omitted, ...withoutZone } = organization('Europe/Paris')
    vi.mocked(getPublicOrganization).mockResolvedValue(withoutZone as OrganizationSettings)
    renderProvider()

    expect(await screen.findByRole('alert')).toHaveTextContent("Impossible de charger l'application")
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('recharge la page quand le fuseau reçu change', async () => {
    vi.mocked(getPublicOrganization)
      .mockResolvedValueOnce(organization('Europe/Paris'))
      .mockResolvedValueOnce(organization('America/Toronto'))
    const queryClient = renderProvider()
    expect(await screen.findByText('fuseau : Europe/Paris')).toBeInTheDocument()

    await act(() => queryClient.invalidateQueries({ queryKey: PUBLIC_ORGANIZATION_QUERY_KEY }))

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    // Plus aucune heure affichée dans l'ancien fuseau en attendant le rechargement.
    expect(screen.queryByText(/fuseau :/)).not.toBeInTheDocument()
  })

  it('ne recharge pas quand le fuseau est inchangé et garde l’application si un rafraîchissement échoue', async () => {
    vi.mocked(getPublicOrganization)
      .mockResolvedValueOnce(organization('Europe/Paris'))
      .mockResolvedValueOnce(organization('Europe/Paris'))
      .mockRejectedValueOnce(new Error('réseau'))
    const queryClient = renderProvider()
    expect(await screen.findByText('fuseau : Europe/Paris')).toBeInTheDocument()

    await act(() => queryClient.invalidateQueries({ queryKey: PUBLIC_ORGANIZATION_QUERY_KEY }))
    await act(() => queryClient.invalidateQueries({ queryKey: PUBLIC_ORGANIZATION_QUERY_KEY }))

    expect(getPublicOrganization).toHaveBeenCalledTimes(3)
    expect(screen.getByText('fuseau : Europe/Paris')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: "Impossible de charger l'application" })).not.toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
  })

  it('ne recharge pas, ni au rafraîchissement suivant, un fuseau adopté sur place (assistant d’installation)', async () => {
    vi.mocked(getPublicOrganization)
      .mockResolvedValueOnce(organization('Europe/Paris'))
      .mockResolvedValueOnce(organization('America/Toronto'))
    const queryClient = renderProvider()
    expect(await screen.findByText('fuseau : Europe/Paris')).toBeInTheDocument()

    await act(() => adoptOrgTimezoneInPlace(queryClient, 'America/Toronto'))
    await act(() => queryClient.invalidateQueries({ queryKey: PUBLIC_ORGANIZATION_QUERY_KEY }))

    expect(getPublicOrganization).toHaveBeenCalledTimes(2)
    expect(getOrgTimezone()).toBe('America/Toronto')
    expect(reload).not.toHaveBeenCalled()
  })

  it('un rafraîchissement en vol avec l’ancien fuseau n’écrase pas un fuseau adopté sur place', async () => {
    const stale = Promise.withResolvers<OrganizationSettings>()
    vi.mocked(getPublicOrganization)
      .mockResolvedValueOnce(organization('Europe/Paris'))
      .mockReturnValueOnce(stale.promise)
    const queryClient = renderProvider()
    expect(await screen.findByText('fuseau : Europe/Paris')).toBeInTheDocument()

    // Retour de focus : la relecture part avant l'enregistrement et répondra après.
    void queryClient.invalidateQueries({ queryKey: PUBLIC_ORGANIZATION_QUERY_KEY })
    await act(() => adoptOrgTimezoneInPlace(queryClient, 'America/Toronto'))
    await act(async () => stale.resolve(organization('Europe/Paris')))

    expect(queryClient.getQueryData<OrganizationSettings>(PUBLIC_ORGANIZATION_QUERY_KEY)?.timezone).toBe(
      'America/Toronto',
    )
    expect(reload).not.toHaveBeenCalled()
  })
})
