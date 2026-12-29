import { useState, type ReactNode } from 'react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { MEMBER_GROUP_NAME_MAX, type AdminMemberGroup } from '@timepick/shared'
import { UserModal } from '@/components/UserModal'
import { UserMultiSelect } from '@/components/admin/UserMultiSelect'
import type { User } from '@/types/user'
import { BulkGroupDialog } from '../BulkGroupDialog'
import { MemberGroupsDialog } from '../MemberGroupsDialog'

// Les vrais hooks tournent : seule la couche HTTP est simulée.
vi.mock('@/services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

import api from '@/services/api'
import { setOrgTimezone } from '@/lib/orgTime'

// La fiche affiche la date d'inscription dans le fuseau de l'organisation.
setOrgTimezone('Europe/Paris')

// Radix Select s'appuie sur ces méthodes, absentes de jsdom.
beforeAll(() => {
  for (const name of ['releasePointerCapture', 'hasPointerCapture', 'scrollIntoView']) {
    if (!(name in HTMLElement.prototype)) {
      Object.defineProperty(HTMLElement.prototype, name, { value: vi.fn(), configurable: true })
    }
  }
})

const INFO: AdminMemberGroup = { id: 'g-info', name: 'Informatique', memberCount: 1 }
const COM: AdminMemberGroup = { id: 'g-com', name: 'Communication', memberCount: 2 }

const member = (id: string, groups: AdminMemberGroup[]): User => ({
  id,
  email: `${id}@example.com`,
  firstName: id,
  role: 'user',
  createdAt: '2026-01-01T00:00:00Z',
  groups: groups.map(({ id: groupId, name }) => ({ id: groupId, name })),
})
const USERS = [member('Alice', [INFO]), member('Bob', [COM, INFO]), member('Chloé', [COM]), member('David', [])]

let groups: AdminMemberGroup[]
let visibleToMembers: boolean

function setup(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
  return userEvent.setup()
}

beforeEach(() => {
  vi.clearAllMocks()
  groups = [COM, INFO]
  visibleToMembers = false
  vi.mocked(api.get).mockImplementation(async (url: string) =>
    url === '/admin/member-groups'
      ? { data: { data: { groups, visibleToMembers } } }
      : url.startsWith('/admin/users/')
        ? { data: { ...USERS.find(({ id }) => url.endsWith(`/${id}`)), bookings: [] } }
        : { data: { users: USERS, pagination: null } },
  )
  vi.mocked(api.post).mockResolvedValue({ data: { data: { id: 'g-new', name: 'Fêtes', changed: 1 } } })
  vi.mocked(api.put).mockResolvedValue({ data: { data: INFO } })
  vi.mocked(api.delete).mockResolvedValue({ data: undefined })
})

describe('Fenêtre « Groupes »', () => {
  async function open() {
    const user = setup(<MemberGroupsDialog />)
    await user.click(screen.getByRole('button', { name: 'Groupes' }))
    return { user, field: await screen.findByLabelText('Nouveau groupe') }
  }

  it('crée un groupe, nom élagué, et vide le champ', async () => {
    const { user, field } = await open()
    await user.type(field, '  Fêtes ')
    await user.click(screen.getByRole('button', { name: 'Ajouter' }))
    expect(api.post).toHaveBeenCalledWith('/admin/member-groups', { name: 'Fêtes' })
    await waitFor(() => expect(field).toHaveValue(''))
  })

  it.each([
    ['', 'Renseignez le nom du groupe.'],
    ['Fêtes, kermesse', 'Le nom ne peut contenir ni virgule ni point-virgule.'],
    ['x'.repeat(MEMBER_GROUP_NAME_MAX + 1), `Le nom compte au plus ${MEMBER_GROUP_NAME_MAX} caractères.`],
  ])('nom « %s » : bouton bloqué, motif rattaché, rien ne part', async (name, message) => {
    const { user, field } = await open()
    if (name) await user.type(field, name)
    const button = screen.getByRole('button', { name: 'Ajouter' })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(message)
    expect(field).toHaveAccessibleDescription(message)
    await user.type(field, '{Enter}')
    expect(api.post).not.toHaveBeenCalled()
  })

  it('échec d’enregistrement : dit dans la fenêtre, saisie conservée', async () => {
    vi.mocked(api.post).mockRejectedValue({ response: { status: 500, data: {} } })
    const { user, field } = await open()
    await user.type(field, 'Fêtes')
    await user.click(screen.getByRole('button', { name: 'Ajouter' }))
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toBeInTheDocument()
    expect(field).toHaveValue('Fêtes')
  })

  it('un nom tapé pendant l’enregistrement du précédent est conservé', async () => {
    const { promise, resolve: respond } = Promise.withResolvers<unknown>()
    vi.mocked(api.post).mockReturnValue(promise)
    const { user, field } = await open()
    await user.type(field, 'Fêtes{Enter}')
    await user.clear(field)
    await user.type(field, 'Jardin')
    respond({ data: { data: { id: 'g-new', name: 'Fêtes' } } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ajouter' })).toBeEnabled())
    expect(field).toHaveValue('Jardin')
  })

  it('Échap quitte le renommage puis la confirmation, sans fermer ni perdre la saisie', async () => {
    const { user, field } = await open()
    await user.type(field, 'Atelier')
    await user.click(screen.getByRole('button', { name: 'Renommer le groupe Informatique' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Renommer le groupe Informatique' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Supprimer le groupe Informatique' }))
    expect(screen.getByRole('button', { name: 'Annuler' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Supprimer le groupe Informatique' })).toHaveFocus()
    expect(field).toHaveValue('Atelier')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('nom déjà pris : message du serveur sous le champ, saisie conservée', async () => {
    const message = 'Ce nom est déjà utilisé par un autre groupe.'
    vi.mocked(api.post).mockRejectedValue({
      response: { status: 409, data: { error: { code: 'MEMBER_GROUP_NAME_TAKEN', message } } },
    })
    const { user, field } = await open()
    await user.type(field, 'informatique')
    await user.click(screen.getByRole('button', { name: 'Ajouter' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(field).toHaveValue('informatique')
  })

  it('après création au bouton : focus dans le champ, nouveau groupe amené à l’écran', async () => {
    const { user, field } = await open()
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    vi.mocked(api.post).mockImplementation(async () => {
      groups = [COM, { id: 'g-new', name: 'Fêtes', memberCount: 0 }, INFO]
      return { data: { data: { id: 'g-new', name: 'Fêtes' } } }
    })
    await user.type(field, 'Fêtes')
    await user.click(screen.getByRole('button', { name: 'Ajouter' }))
    const row = (await screen.findByText('Fêtes')).closest('li')
    expect(field).toHaveFocus()
    expect(scrolled.mock.contexts).toContain(row)
  })

  it('refus de doublon : focus dans le champ, puis levé quand le groupe est supprimé', async () => {
    const message = 'Ce nom est déjà utilisé par un autre groupe.'
    vi.mocked(api.post).mockRejectedValue({
      response: { status: 409, data: { error: { code: 'MEMBER_GROUP_NAME_TAKEN', message } } },
    })
    vi.mocked(api.delete).mockImplementation(async () => {
      groups = [COM]
      return { data: undefined }
    })
    const { user, field } = await open()
    await user.type(field, 'informatique')
    await user.click(screen.getByRole('button', { name: 'Ajouter' }))
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(field).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Supprimer le groupe Informatique' }))
    await user.click(screen.getByRole('button', { name: 'Supprimer' }))
    await waitFor(() => expect(screen.queryByText(message)).toBeNull())
    expect(field).toHaveValue('informatique')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('refus pour un groupe créé par quelqu’un d’autre : reste affiché une fois la liste relue', async () => {
    const message = 'Ce nom est déjà utilisé par un autre groupe.'
    vi.mocked(api.post).mockImplementation(async () => {
      groups = [COM, { id: 'g-other', name: 'Fêtes', memberCount: 0 }, INFO]
      throw { response: { status: 409, data: { error: { code: 'MEMBER_GROUP_NAME_TAKEN', message } } } }
    })
    const { user, field } = await open()
    await user.type(field, 'Fêtes{Enter}')
    expect(await screen.findByText('Fêtes')).toBeInTheDocument()
    expect(screen.getByText(message)).toBeInTheDocument()
  })

  it('renomme dans la ligne et rend le focus au bouton', async () => {
    const { user } = await open()
    await user.click(await screen.findByRole('button', { name: 'Renommer le groupe Informatique' }))
    const input = screen.getByLabelText('Nouveau nom du groupe Informatique')
    expect(input).toHaveFocus()
    await user.clear(input)
    await user.type(input, 'Numérique{Enter}')
    expect(api.put).toHaveBeenCalledWith('/admin/member-groups/g-info', { name: 'Numérique' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Renommer le groupe Informatique' })).toHaveFocus())
  })

  it('annonce ce que la suppression change avant de supprimer', async () => {
    const { user } = await open()
    await user.click(await screen.findByRole('button', { name: 'Supprimer le groupe Communication' }))
    const dialog = screen.getByRole('dialog', { name: 'Supprimer le groupe « Communication » ?' })
    expect(dialog).toHaveTextContent('Le classement de 2 membres est perdu. Les comptes, les invitations et les réservations ne changent pas.')
    expect(api.delete).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Supprimer' }))
    expect(api.delete).toHaveBeenCalledWith('/admin/member-groups/g-com')
    await waitFor(() => expect(screen.getByLabelText('Nouveau groupe')).toHaveFocus())
  })

  it('règle la visibilité pour les membres', async () => {
    const { user } = await open()
    const toggle = await screen.findByRole('switch', { name: 'Montrer à chaque membre ses groupes' })
    expect(toggle).not.toBeChecked()
    // Rechargement qui n'aboutit pas : la nouvelle position ne doit pas l'attendre.
    vi.mocked(api.get).mockReturnValue(new Promise(() => {}))
    await user.click(toggle)
    expect(api.put).toHaveBeenCalledWith('/admin/member-groups/visibility', { visibleToMembers: true })
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(toggle).toBeChecked()
  })
})

describe('Action groupée', () => {
  it.each([
    ['Ajouter au groupe', '/admin/member-groups/g-info/members'],
    ['Retirer du groupe', '/admin/member-groups/g-info/members/remove'],
  ])('« %s » exige un groupe puis porte sur la sélection', async (label, url) => {
    const user = setup(<BulkGroupDialog userIds={['Alice', 'Bob']} />)
    await user.click(await screen.findByRole('button', { name: 'Modifier les groupes' }))
    expect(screen.getByRole('button', { name: label })).toBeDisabled()
    await user.click(screen.getByRole('combobox', { name: 'Groupe' }))
    await user.click(await screen.findByRole('option', { name: 'Informatique' }))
    await user.click(screen.getByRole('button', { name: label }))
    expect(api.post).toHaveBeenCalledWith(url, { userIds: ['Alice', 'Bob'] })
  })

  it('n’apparaît pas sans groupe', async () => {
    groups = []
    setup(<BulkGroupDialog userIds={['Alice']} />)
    await waitFor(() => expect(api.get).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Modifier les groupes' })).not.toBeInTheDocument()
  })
})

describe('Fiche membre', () => {
  const onSave = vi.fn()
  const edit = (user: User) => setup(<UserModal mode="edit" user={user} currentUser={null} onSave={onSave} onClose={vi.fn()} />)

  it('coche les groupes actuels et envoie la nouvelle sélection', async () => {
    const user = edit(USERS[0])
    expect(await screen.findByRole('checkbox', { name: 'Informatique' })).toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: 'Communication' }))
    await user.click(screen.getByRole('checkbox', { name: 'Informatique' }))
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ group_ids: ['g-com'] }))
  })

  it('sans case changée, les groupes ne sont pas envoyés', async () => {
    const user = edit(USERS[0])
    await screen.findByRole('checkbox', { name: 'Informatique' })
    await user.type(screen.getByLabelText('Nom'), 'Martin')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0][0]).toMatchObject({ last_name: 'Martin' })
    expect(onSave.mock.calls[0][0].group_ids).toBeUndefined()
  })

  it('garde un groupe ajouté ailleurs depuis l’ouverture de la fiche', async () => {
    // Fiche ouverte sans groupe ; le serveur, lui, classe déjà Alice dans « Informatique ».
    const user = edit({ ...USERS[0], groups: [] })
    await user.click(await screen.findByRole('checkbox', { name: 'Communication' }))
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect([...onSave.mock.calls[0][0].group_ids].sort()).toEqual(['g-com', 'g-info'])
  })

  it('groupes non chargés : la modification ne les touche pas', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('réseau'))
    const user = edit(USERS[0])
    expect(await screen.findByText("Les groupes n'ont pas pu être chargés. Enregistrer la fiche ne les modifiera pas.")).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(onSave.mock.calls[0][0].group_ids).toBeUndefined()
    // La fiche qui s'affiche ensuite garde les groupes connus.
    expect(await screen.findByText('Informatique')).toBeInTheDocument()
  })
})

describe('Choix des invités', () => {
  function Harness() {
    const [ids, setIds] = useState<string[]>(['David'])
    return (
      <>
        <UserMultiSelect selectedUserIds={ids} onSelectionChange={setIds} />
        <output>{[...ids].sort().join(' ')}</output>
      </>
    )
  }
  const choose = async (user: UserEvent, name: string) => {
    await user.click(screen.getByRole('combobox', { name: 'Filtrer par groupe' }))
    await user.click(await screen.findByRole('option', { name }))
  }

  it('« Sélectionner les N affichés » ajoute le groupe affiché sans perdre la sélection ni créer de doublon', async () => {
    const user = setup(<Harness />)
    await screen.findByText('Alice')
    await choose(user, 'Informatique')
    expect(screen.queryByText('Chloé')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Sélectionner les 2 affichés' }))
    expect(screen.getByRole('status')).toHaveTextContent('Alice Bob David')
    await choose(user, 'Communication')
    await user.click(screen.getByRole('button', { name: 'Sélectionner les 2 affichés' }))
    expect(screen.getByRole('status')).toHaveTextContent('Alice Bob Chloé David')
  })

  it('« Sans groupe » ne montre que les membres non classés', async () => {
    const user = setup(<Harness />)
    await screen.findByText('Alice')
    await choose(user, 'Sans groupe')
    expect(screen.getByText('David', { selector: 'div' })).toBeInTheDocument()
    expect(screen.queryByText('Alice')).not.toBeInTheDocument()
  })
})
