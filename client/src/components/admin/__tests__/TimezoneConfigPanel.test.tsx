import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AxiosError, AxiosHeaders } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ERROR_CODES, type AllowedTimezone } from '@timepick/shared'
import { TimezoneConfigPanel } from '../TimezoneConfigPanel'
import { OrgTimezoneProvider } from '@/providers/OrgTimezoneProvider'
import { getPublicOrganization } from '@/services/organization.service'
import {
  getAllowedTimezones,
  getTimezoneUsage,
  saveOrganizationTimezone,
} from '@/services/settings.service'

const { mockToastError } = vi.hoisted(() => ({ mockToastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: mockToastError, success: vi.fn() } }))

vi.mock('@/services/organization.service', () => ({ getPublicOrganization: vi.fn() }))
vi.mock('@/services/settings.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/settings.service')>()),
  getAllowedTimezones: vi.fn(),
  getTimezoneUsage: vi.fn(),
  saveOrganizationTimezone: vi.fn(),
}))

const TIMEZONES: AllowedTimezone[] = [
  { id: 'America/Toronto', utcOffset: '-05:00' },
  { id: 'Asia/Kolkata', utcOffset: '+05:30' },
  { id: 'Europe/Berlin', utcOffset: '+01:00' },
  { id: 'Europe/Paris', utcOffset: '+01:00' },
  { id: 'UTC', utcOffset: '+00:00' },
]

const REFUSED_MESSAGE =
  "Ce fuseau horaire n'est pas proposé par TimePick : le fuseau actuel est conservé. Choisissez-en un dans la liste."

function refusedTimezoneError(): AxiosError {
  return new AxiosError('Request failed with status code 400', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 400,
    statusText: 'Bad Request',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: { error: { code: ERROR_CODES.TIMEZONE_NOT_ALLOWED, message: REFUSED_MESSAGE } },
  })
}

/**
 * Panneau monté sous le VRAI fournisseur racine, organisation en Europe/Paris :
 * le rechargement d'AD-8 est celui que l'application déclenche réellement.
 */
async function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <OrgTimezoneProvider>
        <TimezoneConfigPanel />
      </OrgTimezoneProvider>
    </QueryClientProvider>,
  )
  const combobox = await screen.findByRole('combobox', { name: 'Fuseau horaire' })
  await waitFor(() => expect(combobox).toBeEnabled())
  return { combobox, user: userEvent.setup() }
}

async function choose(user: ReturnType<typeof userEvent.setup>, combobox: HTMLElement, label: string) {
  await user.click(combobox)
  await user.click(await screen.findByRole('option', { name: label }))
}

describe('TimezoneConfigPanel', () => {
  const originalLocation = window.location
  const reload = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window, 'location', { writable: true, value: { reload } })
    vi.mocked(getPublicOrganization).mockResolvedValue({
      name: 'Asso',
      logo: '',
      description: '',
      homepageFacade: true,
      timezone: 'Europe/Paris',
      iconVersion: '',
    })
    vi.mocked(getAllowedTimezones).mockResolvedValue(TIMEZONES)
    vi.mocked(getTimezoneUsage).mockResolvedValue({ slots: 3, exercises: 1 })
    vi.mocked(saveOrganizationTimezone).mockImplementation(async (timezone) => timezone)
  })

  afterEach(() => {
    Object.defineProperty(window, 'location', { writable: true, value: originalLocation })
  })

  it('présélectionne le fuseau courant et liste chaque fuseau « identifiant — UTC±h »', async () => {
    const { combobox, user } = await renderPanel()

    expect(combobox).toHaveTextContent('Europe/Paris — UTC+1')
    expect(screen.getByText(/Actuel : Europe\/Paris — UTC\+1\./)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
    expect(getAllowedTimezones).toHaveBeenCalledWith('admin')

    await user.click(combobox)
    const options = await screen.findAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      'America/Toronto — UTC\u22125',
      'Asia/Kolkata — UTC+5:30',
      'Europe/Berlin — UTC+1',
      'Europe/Paris — UTC+1',
      'UTC — UTC+0',
    ])
    // Entrée courante surlignée à l'ouverture.
    expect(screen.getByRole('option', { name: 'Europe/Paris — UTC+1' })).toHaveAttribute('aria-selected', 'true')
  })

  it('filtre la liste par la recherche, et le dit quand rien ne correspond', async () => {
    const { combobox, user } = await renderPanel()
    await user.click(combobox)
    const search = await screen.findByRole('combobox', { name: 'Rechercher un fuseau' })

    await user.type(search, 'toronto')
    await waitFor(() =>
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
        'America/Toronto — UTC\u22125',
      ]),
    )

    await user.clear(search)
    await user.type(search, 'atlantide')
    expect(await screen.findByText('Aucun fuseau ne correspond à cette recherche.')).toBeInTheDocument()
    expect(screen.queryAllByRole('option')).toEqual([])
  })

  it('confirme avant d’enregistrer quand des créneaux ou exercices existent, puis recharge la page après succès', async () => {
    const { combobox, user } = await renderPanel()
    await choose(user, combobox, 'America/Toronto — UTC\u22125')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Passer au fuseau America/Toronto ?' })
    expect(dialog).toHaveTextContent("L'instance contient 3 créneaux et 1 exercice.")
    expect(dialog).toHaveTextContent("les heures affichées sont décalées (de \u22126h aujourd'hui)")
    expect(dialog).toHaveTextContent('les heures réalisées des exercices sont recalculées')
    expect(dialog).toHaveTextContent('les e-mails déjà envoyés et les exports déjà téléchargés ne changent pas.')
    expect(dialog).toHaveTextContent('les modifications non enregistrées des autres onglets seront perdues.')
    expect(saveOrganizationTimezone).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: 'Changer de fuseau' }))

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(saveOrganizationTimezone).toHaveBeenCalledWith('America/Toronto', 'admin')
  })

  it('annonce un écart d’une demi-heure en heures et minutes', async () => {
    const { combobox, user } = await renderPanel()
    await choose(user, combobox, 'Asia/Kolkata — UTC+5:30')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      "les heures affichées sont décalées (de +4h30 aujourd'hui)",
    )
  })

  it('« Réinitialiser » revient au fuseau courant et efface le refus affiché', async () => {
    vi.mocked(saveOrganizationTimezone).mockRejectedValue(refusedTimezoneError())
    const { combobox, user } = await renderPanel()
    await choose(user, combobox, 'America/Toronto — UTC\u22125')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await user.click(await screen.findByRole('button', { name: 'Changer de fuseau' }))
    expect(await screen.findByText(REFUSED_MESSAGE)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Réinitialiser' }))

    expect(combobox).toHaveTextContent('Europe/Paris — UTC+1')
    expect(screen.queryByText(REFUSED_MESSAGE)).not.toBeInTheDocument()
    expect(combobox).not.toHaveAttribute('aria-invalid')
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Réinitialiser' })).toBeDisabled()
  })

  it('annuler la confirmation n’écrit rien et ne recharge pas', async () => {
    const { combobox, user } = await renderPanel()
    await choose(user, combobox, 'America/Toronto — UTC\u22125')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await user.click(await screen.findByRole('button', { name: 'Annuler' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(saveOrganizationTimezone).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('enregistre sans confirmation quand l’instance n’a ni créneau ni exercice', async () => {
    vi.mocked(getTimezoneUsage).mockResolvedValue({ slots: 0, exercises: 0 })
    const { combobox, user } = await renderPanel()
    await choose(user, combobox, 'UTC — UTC+0')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(saveOrganizationTimezone).toHaveBeenCalledWith('UTC', 'admin')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('confirme quand même si le décompte échoue, et annonce des heures identiques aujourd’hui sans les dire inchangées', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(getTimezoneUsage).mockRejectedValue(new Error('réseau'))
    const { combobox, user } = await renderPanel()
    await choose(user, combobox, 'Europe/Berlin — UTC+1')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent("Le nombre de créneaux et d'exercices n'a pas pu être vérifié.")
    expect(dialog).toHaveTextContent(
      "les heures affichées sont identiques aujourd'hui, mais peuvent être décalées aux dates où les deux fuseaux ne changent pas d'heure en même temps",
    )
    expect(saveOrganizationTimezone).not.toHaveBeenCalled()
  })

  it('refus 400 étiqueté : message serveur sous le champ, pas de toast, pas de rechargement', async () => {
    vi.mocked(saveOrganizationTimezone).mockRejectedValue(refusedTimezoneError())
    const { combobox, user } = await renderPanel()
    await choose(user, combobox, 'America/Toronto — UTC\u22125')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await user.click(await screen.findByRole('button', { name: 'Changer de fuseau' }))

    const alert = await screen.findByText(REFUSED_MESSAGE)
    expect(alert).toHaveAttribute('role', 'alert')
    expect(combobox).toHaveAttribute('aria-invalid', 'true')
    expect(combobox.getAttribute('aria-describedby')).toContain(alert.id)
    expect(mockToastError).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
  })

  it('autre échec : toast R14, pas de rechargement', async () => {
    vi.mocked(saveOrganizationTimezone).mockRejectedValue(new Error('boom'))
    const { combobox, user } = await renderPanel()
    await choose(user, combobox, 'America/Toronto — UTC\u22125')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await user.click(await screen.findByRole('button', { name: 'Changer de fuseau' }))

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        "L'enregistrement du fuseau horaire a échoué. Le fuseau actuel est conservé ; réessayez.",
      ),
    )
    expect(reload).not.toHaveBeenCalled()
  })

  it('liste en échec : bannière, sélecteur désactivé, fuseau actuel annoncé', async () => {
    vi.mocked(getAllowedTimezones).mockRejectedValue(new Error('réseau'))
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <OrgTimezoneProvider>
          <TimezoneConfigPanel />
        </OrgTimezoneProvider>
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "La liste des fuseaux n'a pas pu être chargée. Le fuseau actuel (Europe/Paris) reste en vigueur.",
    )
    expect(screen.getByRole('combobox', { name: 'Fuseau horaire' })).toBeDisabled()
  })
})
