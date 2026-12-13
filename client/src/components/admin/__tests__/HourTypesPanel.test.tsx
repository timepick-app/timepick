import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import type { AdminHourType, HourTypeUsage } from '@timepick/shared'
import { HourTypesPanel } from '../HourTypesPanel'

vi.mock('@/services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: toastError } }))

import api from '@/services/api'

const unused: HourTypeUsage = { events: 0, slots: 0, entries: 0 }
const HEURES: AdminHourType = { id: 't-heures', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true, usage: unused }
const ASSO: AdminHourType = { id: 't-asso', name: 'Associatives', code: 'A', color: 'amber' as const, isDefault: false, usage: unused }

function setup(types: AdminHourType[], usage: Record<string, HourTypeUsage> = {}) {
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    const match = /^\/admin\/hour-types\/(.+)\/usage$/.exec(url)
    return { data: { data: match ? (usage[match[1]] ?? unused) : types } }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<HourTypesPanel />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  })
  return userEvent.setup()
}

async function openMenu(user: UserEvent, name: string) {
  await user.click(await screen.findByRole('button', { name: `Actions du type ${name}` }))
  return screen.findByRole('menu')
}

describe('HourTypesPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.delete).mockResolvedValue({ data: undefined })
  })

  it('compte par type les événements, créneaux et heures déclarées, chacun sous son en-tête', async () => {
    setup([HEURES, { ...ASSO, usage: { events: 2, slots: 1, entries: 7 } }])
    const row = (await screen.findByText('Associatives')).closest('tr')!
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    const cells = within(row).getAllByRole('cell').map((c) => c.textContent)
    expect(headers.slice(1, 4)).toEqual(['Événements', 'Créneaux', 'Heures déclarées'])
    expect(cells.slice(1, 4)).toEqual(['2', '1', '7'])
  })

  it('écriture d’un type : relit les types (admin et membre) et les heures (admin et membre), même en échec', async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
    const user = setup([HEURES, ASSO])
    await user.click(within(await openMenu(user, 'Associatives')).getByRole('menuitem', { name: 'Supprimer' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Supprimer' }))
    await waitFor(() => expect(api.delete).toHaveBeenCalled())
    await waitFor(() => {
      const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey))
      for (const key of [['admin', 'hour-types'], ['me', 'hour-types'], ['admin', 'hours'], ['me', 'hours']]) {
        expect(keys).toContain(JSON.stringify(key))
      }
    })
    invalidate.mockRestore()
  })

  it('dialogue fermé : focus rendu au bouton ⋯ de la ligne ; ligne supprimée : à « Ajouter un type »', async () => {
    const user = setup([HEURES, ASSO])
    const trigger = await screen.findByRole('button', { name: 'Actions du type Associatives' })
    await user.click(within(await openMenu(user, 'Associatives')).getByRole('menuitem', { name: 'Modifier' }))
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(trigger).toHaveFocus())

    vi.mocked(api.get).mockImplementation(async (url: string) => ({
      data: { data: /\/usage$/.test(url) ? unused : [HEURES] },
    }))
    await user.click(within(await openMenu(user, 'Associatives')).getByRole('menuitem', { name: 'Supprimer' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Supprimer' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Actions du type Associatives' })).not.toBeInTheDocument())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ajouter un type' })).toHaveFocus())
  })

  it('dernier type : Supprimer désactivé, motif affiché et rattaché', async () => {
    const user = setup([HEURES])
    expect(await screen.findByText("Il faut au moins un type d'heures.")).toBeInTheDocument()
    expect(screen.getByText('Par défaut')).toBeInTheDocument()

    const menu = await openMenu(user, 'Heures')
    const remove = within(menu).getByRole('menuitem', { name: 'Supprimer' })
    expect(remove).toHaveAttribute('aria-disabled', 'true')
    expect(remove).toHaveAccessibleDescription("Il faut au moins un type d'heures.")
    expect(within(menu).getByRole('menuitem', { name: 'Définir par défaut' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('type inutilisé autre que le défaut : confirmation simple, suppression sans remplaçant', async () => {
    const user = setup([HEURES, ASSO])
    await user.click(within(await openMenu(user, 'Associatives')).getByRole('menuitem', { name: 'Supprimer' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveAccessibleName('Supprimer le type « Associatives » ?')
    expect(await within(dialog).findByText("Ce type n'est utilisé par aucun événement, créneau ni heure déclarée.")).toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Remplacer par')).not.toBeInTheDocument()

    const listReads = () => vi.mocked(api.get).mock.calls.filter(([url]) => url === '/admin/hour-types').length
    const readsBefore = listReads()
    await user.click(within(dialog).getByRole('button', { name: 'Supprimer' }))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/admin/hour-types/t-asso', { params: undefined }))
    // Succès : dialogue fermé, liste relue.
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitFor(() => expect(listReads()).toBeGreaterThan(readsBefore))
  })

  it('Modifier : nom prérempli, enregistrement par PUT sur le type, dialogue fermé', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: { data: { ...ASSO, name: 'Bénévolat' } } })
    const user = setup([HEURES, ASSO])
    await user.click(within(await openMenu(user, 'Associatives')).getByRole('menuitem', { name: 'Modifier' }))

    const dialog = await screen.findByRole('dialog')
    const input = within(dialog).getByLabelText('Nom')
    expect(input).toHaveValue('Associatives')
    await user.clear(input)
    await user.type(input, '  Bénévolat ')
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/admin/hour-types/t-asso', { name: 'Bénévolat', code: 'A', color: 'amber' }))
    expect(api.post).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('Définir par défaut sur un autre type : PUT …/default', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: { data: { ...ASSO, isDefault: true } } })
    const user = setup([HEURES, ASSO])
    await user.click(within(await openMenu(user, 'Associatives')).getByRole('menuitem', { name: 'Définir par défaut' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/admin/hour-types/t-asso/default'))
  })

  it('type par défaut, même inutilisé : remplaçant exigé, transfert annoncé', async () => {
    const user = setup([HEURES, ASSO])
    await user.click(within(await openMenu(user, 'Heures')).getByRole('menuitem', { name: 'Supprimer' }))

    const dialog = await screen.findByRole('alertdialog')
    const confirm = within(dialog).getByRole('button', { name: 'Supprimer' })
    await within(dialog).findByText('Choisissez le type de remplacement.')
    expect(confirm).toBeDisabled()
    expect(confirm).toHaveAccessibleDescription('Choisissez le type de remplacement.')

    await user.click(within(dialog).getByLabelText('Remplacer par'))
    await user.click(await screen.findByRole('option', { name: 'Associatives' }))
    expect(within(dialog).getByText(/C'est le type par défaut : « Associatives » le deviendra\./)).toBeInTheDocument()

    await user.click(confirm)
    await waitFor(() =>
      expect(api.delete).toHaveBeenCalledWith('/admin/hour-types/t-heures', { params: { replacementId: 't-asso' } }),
    )
  })

  it('type utilisé : annonce chiffrée des volumes relus à l’ouverture', async () => {
    const user = setup([HEURES, ASSO], { 't-asso': { events: 2, slots: 1, entries: 0 } })
    await user.click(within(await openMenu(user, 'Associatives')).getByRole('menuitem', { name: 'Supprimer' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(await within(dialog).findByText('2 événements et 1 créneau passeront dans le type de remplacement.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Supprimer' })).toBeDisabled()
  })

  it('nom : vide ou trop long ⇒ Enregistrer désactivé avec son motif', async () => {
    const user = setup([HEURES])
    await user.click(await screen.findByRole('button', { name: 'Ajouter un type' }))
    const dialog = await screen.findByRole('dialog')
    const save = within(dialog).getByRole('button', { name: 'Enregistrer' })

    expect(save).toBeDisabled()
    expect(save).toHaveAccessibleDescription("Renseignez le nom du type d'heures.")

    await user.type(within(dialog).getByLabelText('Nom'), 'x'.repeat(61))
    expect(save).toHaveAccessibleDescription('Le nom compte au plus 60 caractères.')
  })

  it('nom déjà pris : erreur du serveur sous le champ, sans toast', async () => {
    vi.mocked(api.post).mockRejectedValue({
      response: {
        status: 409,
        data: { error: { code: 'HOUR_TYPE_NAME_TAKEN', message: "Ce nom est déjà utilisé par un autre type d'heures." } },
      },
    })
    const user = setup([HEURES])
    await user.click(await screen.findByRole('button', { name: 'Ajouter un type' }))
    const dialog = await screen.findByRole('dialog')
    const input = within(dialog).getByLabelText('Nom')
    await user.type(input, 'heures')
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Ce nom est déjà utilisé par un autre type d'heures.")
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription("Ce nom est déjà utilisé par un autre type d'heures.")
    expect(toastError).not.toHaveBeenCalled()
  })
  async function openCreate(user: UserEvent) {
    await user.click(await screen.findByRole('button', { name: 'Ajouter un type' }))
    return screen.findByRole('dialog')
  }

  it('carte : type en badge à sa couleur à partir de deux types, sans pastille à code', async () => {
    setup([HEURES, ASSO])
    const row = (await screen.findByText('Associatives')).closest('tr')!
    const badge = within(row).getByText('Associatives').closest('[style]')
    expect(badge?.getAttribute('style')).toContain('--category: hsl(var(--category-amber))')
    expect(within(row).queryByText('A')).not.toBeInTheDocument()
  })

  it('carte à un seul type : aucune pastille (P2)', async () => {
    setup([HEURES])
    const row = (await screen.findByText('Heures')).closest('tr')!
    expect(within(row).queryByText('H')).not.toBeInTheDocument()
  })

  it('création : code prérempli par l’initiale, sinon la lettre suivante ; première couleur libre', async () => {
    const user = setup([HEURES, ASSO])
    const dialog = await openCreate(user)
    const code = within(dialog).getByLabelText('Code court')
    // Blue (Heures) et amber (Associatives) pris ⇒ vert.
    expect(within(dialog).getByRole('radio', { name: 'Vert' })).toBeChecked()

    await user.type(within(dialog).getByLabelText('Nom'), 'Formation')
    expect(code).toHaveValue('F')
    await user.clear(within(dialog).getByLabelText('Nom'))
    await user.type(within(dialog).getByLabelText('Nom'), 'Hebdo')
    expect(code).toHaveValue('E') // H pris par « Heures »
    await user.clear(within(dialog).getByLabelText('Nom'))
    await user.type(within(dialog).getByLabelText('Nom'), 'ah')
    expect(code).toHaveValue('AH') // A et H pris ⇒ initiale + lettre suivante

    vi.mocked(api.post).mockResolvedValue({ data: { data: { id: 'n', name: 'ah', code: 'AH', color: 'green', isDefault: false } } })
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/hour-types', { name: 'ah', code: 'AH', color: 'green' }))
  })

  it('code saisi : n’est plus réécrit par le nom ; invalide ⇒ Enregistrer désactivé avec son motif', async () => {
    const user = setup([HEURES])
    const dialog = await openCreate(user)
    const code = within(dialog).getByLabelText('Code court')
    await user.type(code, 'Z')
    await user.type(within(dialog).getByLabelText('Nom'), 'Formation')
    expect(code).toHaveValue('Z')

    const save = within(dialog).getByRole('button', { name: 'Enregistrer' })
    for (const value of ['A B', 'ABC', '!']) {
      await user.clear(code)
      await user.type(code, value)
      expect(save).toBeDisabled()
      expect(save).toHaveAccessibleDescription('Le code court compte 1 ou 2 lettres ou chiffres.')
    }
  })

  it('les 8 couleurs sont nommées et se choisissent au clavier', async () => {
    const user = setup([HEURES])
    const dialog = await openCreate(user)
    const group = within(dialog).getByRole('radiogroup', { name: 'Couleur' })
    expect(within(group).getAllByRole('radio')).toHaveLength(9)
    for (const name of ['Bleu', 'Ambre', 'Vert', 'Rose', 'Violet', 'Turquoise', 'Orange', 'Ardoise', 'Personnalisée']) {
      expect(within(group).getByRole('radio', { name })).toBeInTheDocument()
    }
    const amber = within(group).getByRole('radio', { name: 'Ambre' })
    expect(amber).toBeChecked() // bleu pris par « Heures »
    await user.click(amber)
    // Flèche : le focus passe à la couleur suivante ; Espace la coche (jsdom ne rejoue pas
    // la sélection au focus de Radix, vérifiée au navigateur).
    await user.keyboard('{ArrowRight}')
    expect(within(group).getByRole('radio', { name: 'Vert' })).toHaveFocus()
    await user.keyboard('[Space]')
    expect(within(group).getByRole('radio', { name: 'Vert' })).toBeChecked()
  })

  it('Personnalisée : #RRGGBB validé, enregistré en minuscules ; avertissement sans blocage si le code est peu lisible', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { data: { id: 'n', name: 'Gris', code: 'G', color: '#777777', isDefault: false } } })
    const user = setup([HEURES])
    const dialog = await openCreate(user)
    await user.type(within(dialog).getByLabelText('Nom'), 'Gris')
    await user.click(within(dialog).getByRole('radio', { name: 'Personnalisée' }))

    const hex = within(dialog).getByLabelText('Couleur personnalisée, code #RRGGBB')
    const save = within(dialog).getByRole('button', { name: 'Enregistrer' })
    await user.clear(hex)
    await user.type(hex, '#12345')
    expect(save).toHaveAccessibleDescription('Saisissez la couleur personnalisée au format #RRGGBB.')

    await user.clear(hex)
    await user.type(hex, '#A1B2C3') // code à l'encre lisible (8,8:1), mais teinte claire : la pastille se détache peu du fond blanc
    expect(save).toBeEnabled()
    expect(within(dialog).queryByText(/peu lisible/)).not.toBeInTheDocument()
    const fillWarning = within(dialog).getByText(/se détachera peu du fond blanc/)
    expect(hex).toHaveAccessibleDescription(fillWarning.textContent!)

    await user.clear(hex)
    await user.type(hex, '#777777') // meilleur contraste 4,48:1
    const warning = within(dialog).getByText(/Le code sera peu lisible sur cette couleur/)
    expect(hex).toHaveAccessibleDescription(warning.textContent!)
    expect(save).toBeEnabled()

    await user.clear(hex)
    await user.type(hex, '#7A7A7A')
    await user.click(save)
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/hour-types', { name: 'Gris', code: 'G', color: '#7a7a7a' }))
  })

  it('Modifier un type à couleur personnalisée : « Personnalisée » cochée, valeur reprise', async () => {
    const custom: AdminHourType = { ...ASSO, color: '#a1b2c3' }
    const user = setup([HEURES, custom])
    await user.click(within(await openMenu(user, 'Associatives')).getByRole('menuitem', { name: 'Modifier' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('radio', { name: 'Personnalisée' })).toBeChecked()
    expect(within(dialog).getByLabelText('Couleur personnalisée, code #RRGGBB')).toHaveValue('#a1b2c3')
    expect(within(dialog).getByLabelText('Code court')).toHaveValue('A')
  })

  it('code déjà pris : erreur du serveur sous le champ Code court, sans toast', async () => {
    vi.mocked(api.post).mockRejectedValue({
      response: {
        status: 409,
        data: { error: { code: 'HOUR_TYPE_CODE_TAKEN', message: "Ce code court est déjà utilisé par un autre type d'heures." } },
      },
    })
    const user = setup([HEURES])
    const dialog = await openCreate(user)
    await user.type(within(dialog).getByLabelText('Nom'), 'Formation')
    const code = within(dialog).getByLabelText('Code court')
    await user.clear(code)
    await user.type(code, 'h')
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Ce code court est déjà utilisé par un autre type d'heures.")
    expect(code).toHaveAttribute('aria-invalid', 'true')
    expect(code).toHaveAccessibleDescription(expect.stringContaining('Ce code court est déjà utilisé'))
    expect(toastError).not.toHaveBeenCalled()
  })
})
