import { render, screen, fireEvent, within, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { UsersDataTable, type UsersDataTableProps } from '../UsersDataTable'
import type { User } from '@/types/user'

// useBulkDeleteUsers est mocké pour tous les tests afin d'éviter les appels réseau.
// mockMutate est réinitialisé via beforeEach ; T1 injecte son implémentation inline.
const mockMutate = vi.hoisted(() => vi.fn())

vi.mock('@/hooks/useUsers', () => ({
  useBulkDeleteUsers: () => ({ mutate: mockMutate, isPending: false }),
  useRevokeUserSessions: () => ({ mutate: vi.fn(), isPending: false }),
}))

// Avertissement d'heures de la suppression groupée : aucune heure en jeu ici
// (cas chiffrés dans UsersBulkActions.test).
vi.mock('@/services/api', () => ({
  default: { get: vi.fn(async () => ({ data: { data: { hourTypes: [{ id: 'ht-1', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }], realized: [{ hourTypeId: 'ht-1', total: { minutes: 0, hours: 0 } }], bookings: 0, entries: 0, pending: [], pendingEntries: 0 } } })) },
}))

import api from '@/services/api'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

const USERS: User[] = [
  {
    id: 'u1',
    email: 'alice@example.com',
    firstName: 'Alice',
    lastName: 'Martin',
    role: 'user',
    createdAt: '2026-06-12T10:00:00Z',
    bookingCount: 2,
  },
  {
    id: 'u2',
    email: 'bob@example.com',
    firstName: 'Bob',
    lastName: 'Durand',
    role: 'admin',
    createdAt: '2026-06-12T10:00:00Z',
    bookingCount: 0,
  },
]

function baseProps(): UsersDataTableProps {
  return {
    users: USERS,
    pageIndex: 0,
    pageSize: 20,
    pageCount: 3,
    isLoading: false,
    search: '',
    onSearchChange: vi.fn(),
    role: '',
    onRoleChange: vi.fn(),
    groups: [],
    groupId: '',
    onGroupChange: vi.fn(),
    onPaginationChange: vi.fn(),
    onEdit: vi.fn(),
    onOpen: vi.fn(),
    onOpenHours: vi.fn(),
    onDelete: vi.fn(),
  }
}

function renderTable(overrides: Partial<UsersDataTableProps> = {}) {
  const props: UsersDataTableProps = { ...baseProps(), ...overrides }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const utils = render(
    <QueryClientProvider client={client}>
      <UsersDataTable {...props} />
    </QueryClientProvider>
  )
  return { ...utils, props }
}

describe('UsersDataTable', () => {
  beforeEach(() => {
    mockMutate.mockReset()
  })

  // ─── Tests existants ─────────────────────────────────────────────────────────

  it('affiche les lignes (nom, badge rôle, date)', () => {
    const { container } = renderTable()
    expect(container.textContent).toContain('Alice Martin')
    expect(container.textContent).toContain('Membre')
    expect(container.textContent).toContain('Admin')
    expect(container.textContent).toContain('12/06/2026')
  })

  it('affiche le message vide quand la liste est vide et non en chargement', () => {
    const { container } = renderTable({ users: [] })
    expect(container.textContent).toContain('Aucun membre trouvé')
  })

  it('remonte la saisie de recherche via onSearchChange', () => {
    const { props } = renderTable()
    fireEvent.change(
      screen.getByPlaceholderText('Rechercher par e-mail ou nom...'),
      { target: { value: 'ali' } }
    )
    expect(props.onSearchChange).toHaveBeenCalledWith('ali')
  })

  it('révèle la barre d\u2019actions groupées après sélection d\u2019une ligne', async () => {
    renderTable()
    fireEvent.click(screen.getAllByLabelText('Sélectionner la ligne')[0])
    const bar = await screen.findByRole('toolbar', { name: 'Actions groupées' })
    expect(bar).toBeInTheDocument()
    expect(bar.textContent).toContain('1 membre sélectionné')
  })

  it('remonte le changement de page via onPaginationChange', () => {
    const { props } = renderTable({ pageCount: 3 })
    fireEvent.click(screen.getByLabelText('Page suivante'))
    expect(props.onPaginationChange).toHaveBeenCalledWith({ pageIndex: 1, pageSize: 20 })
  })

  // ─── Nouveaux tests ──────────────────────────────────────────────────────────

  it('T1 - suppression en masse E2E : dialog, confirmation et reset de sélection', async () => {
    mockMutate.mockImplementation(
      (ids: string[], opts: { onSuccess: (d: { deleted: number; deletedBookings: number; skipped: [] }) => void }) => {
        opts.onSuccess({ deleted: ids.length, deletedBookings: 0, skipped: [] })
      }
    )
    // u2 est l'administrateur connecté : la table le transmet à la barre groupée.
    renderTable({ currentUserId: 'u2' })

    // Cocher les 2 lignes
    const checkboxes = screen.getAllByLabelText('Sélectionner la ligne')
    fireEvent.click(checkboxes[0])
    fireEvent.click(checkboxes[1])

    // Cliquer 'Supprimer' dans la barre d'actions groupées
    const toolbar = await screen.findByRole('toolbar', { name: 'Actions groupées' })
    fireEvent.click(within(toolbar).getByRole('button', { name: /Supprimer/ }))

    // L'AlertDialog doit apparaître avec le bon titre
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('Supprimer 2 membres ?')).toBeInTheDocument()

    // Cliquer le bouton de confirmation, une fois les heures concernées lues
    const confirm = within(dialog).getByRole('button', { name: 'Supprimer' })
    await waitFor(() => expect(confirm).toBeEnabled())
    fireEvent.click(confirm)

    // L'avertissement d'heures écarte le compte connecté, que le serveur ignore.
    expect(api.get).toHaveBeenCalledWith('/admin/hours/impact', { params: { userIds: 'u1' } })

    // mockMutate doit être appelé avec les deux ids dans l'ordre de la table
    expect(mockMutate).toHaveBeenCalledWith(
      ['u1', 'u2'],
      expect.objectContaining({ onSuccess: expect.any(Function) })
    )

    // La barre disparaît : onSuccess avec deleted>0 déclenche resetRowSelection
    await waitFor(() => {
      expect(screen.queryByRole('toolbar', { name: 'Actions groupées' })).not.toBeInTheDocument()
    })
  })

  it('T2 - liste rechargée : les lignes encore affichées restent cochées, les autres non', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const props = baseProps()
    const ui = (users: User[]) => (
      <QueryClientProvider client={client}>
        <UsersDataTable {...props} users={users} />
      </QueryClientProvider>
    )
    const { rerender } = render(ui(USERS))
    for (const box of screen.getAllByLabelText('Sélectionner la ligne')) fireEvent.click(box)
    const bar = () => screen.queryByRole('toolbar', { name: 'Actions groupées' })
    expect(bar()).toHaveTextContent('2 membres sélectionnés')

    const carol: User = { id: 'u3', email: 'carol@example.com', role: 'user', createdAt: '2026-06-12T10:00:00Z' }
    rerender(ui([{ ...USERS[0] }, carol]))
    expect(bar()).toHaveTextContent('1 membre sélectionné')

    rerender(ui([carol]))
    expect(bar()).not.toBeInTheDocument()
    // Revenir à la page précédente ne recoche rien.
    rerender(ui(USERS))
    expect(bar()).not.toBeInTheDocument()
  })

  it('liste vidée par les filtres : le dit, et « Effacer les filtres » les lève tous', () => {
    const { props } = renderTable({ users: [], search: 'zz', role: 'admin', groupId: 'g-1' })
    expect(screen.getByText('Aucun membre ne correspond à ces filtres.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Effacer les filtres' }))
    expect(props.onSearchChange).toHaveBeenCalledWith('')
    expect(props.onRoleChange).toHaveBeenCalledWith('')
    expect(props.onGroupChange).toHaveBeenCalledWith('')
    expect(screen.getByRole('searchbox', { name: 'Rechercher un membre par e-mail ou nom' })).toHaveFocus()
  })

  it('état erreur : affiche le message, le bouton Réessayer, et masque le message vide', () => {
    const onRetry = vi.fn()
    renderTable({ error: 'Boom', onRetry, users: [] })

    expect(screen.getByText('Boom')).toBeInTheDocument()
    const retryBtn = screen.getByRole('button', { name: 'Réessayer' })
    expect(retryBtn).toBeInTheDocument()
    fireEvent.click(retryBtn)
    expect(onRetry).toHaveBeenCalledTimes(1)
    // L'erreur prime sur le message vide (branches mutuellement exclusives)
    expect(screen.queryByText('Aucun membre trouvé')).not.toBeInTheDocument()
  })

  it.each<['admin' | '', string]>([
    ['admin', 'Administrateurs'],
    ['', 'Tous les rôles'],
  ])('T7 - trigger du filtre rôle affiche la valeur courante (role=%j → "%s")', (role, label) => {
    // Repli jsdom : on vérifie la valeur affichée sans ouvrir le popover Radix
    renderTable({ role })
    expect(screen.getByLabelText('Filtrer par rôle')).toHaveTextContent(label)
  })

  it('la fiche s’ouvre au clic sur la ligne ou sur le nom, pas depuis la case ni le menu', async () => {
    const user = userEvent.setup()
    const { props } = renderTable()
    await user.click(screen.getAllByLabelText('Sélectionner la ligne')[0])
    await user.click(screen.getAllByRole('button', { name: 'Actions du membre' })[0])
    await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))
    await waitFor(() => expect(props.onEdit).toHaveBeenCalledWith(USERS[0]))
    expect(props.onOpen).not.toHaveBeenCalled()

    await user.click(screen.getAllByText('bob@example.com')[0])
    expect(props.onOpen).toHaveBeenLastCalledWith(USERS[1])
    // Le focus reviendra au nom à la fermeture de la fiche.
    expect(screen.getByRole('button', { name: 'Ouvrir la fiche de Bob Durand' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: "Ouvrir la fiche d'Alice Martin" }))
    expect(props.onOpen).toHaveBeenLastCalledWith(USERS[0])
    expect(props.onOpen).toHaveBeenCalledTimes(2)
  })

  it('T8 - cellule Nom affiche "-" et Réservations "0" pour un user sans nom ni bookingCount', () => {
    const edgeUser: User = {
      id: 'u3',
      email: 'edge@example.com',
      firstName: null,
      lastName: null,
      role: 'user',
      createdAt: '2026-06-12T10:00:00Z',
      // bookingCount absent → undefined → ?? 0
    }
    const { container } = renderTable({ users: [edgeUser] })
    const rows = container.querySelectorAll('tbody tr')
    expect(rows).toHaveLength(1)
    const rowText = rows[0].textContent ?? ''
    // formatFullName(null, null) → '' → accessorFn || '-'
    expect(rowText).toContain('-')
    // bookingCount ?? 0
    expect(rowText).toContain('0')
  })

  it('T11 - affiche au moins 5 lignes squelette quand isLoading=true', () => {
    const { container } = renderTable({ users: [], isLoading: true })
    // DataTableContent(skeletonRows=5) génère 5 <tr> dans <tbody>
    const skeletonRows = container.querySelectorAll('tbody tr')
    expect(skeletonRows.length).toBeGreaterThanOrEqual(5)
    expect(container.textContent).not.toContain('Aucun membre trouvé')
  })

  it('T12 - le bouton Effacer la recherche appelle onSearchChange avec chaîne vide', () => {
    const { props } = renderTable({ search: 'alice' })
    fireEvent.click(screen.getByLabelText('Effacer la recherche'))
    expect(props.onSearchChange).toHaveBeenCalledWith('')
  })

  it('T12 - Escape réinitialise la sélection et ferme la barre groupée', async () => {
    renderTable()
    fireEvent.click(screen.getAllByLabelText('Sélectionner la ligne')[0])
    expect(screen.getByRole('toolbar', { name: 'Actions groupées' })).toBeInTheDocument()

    // DataTableBulkActions écoute keydown sur window ; act() évite l'avertissement React
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })

    await waitFor(() => {
      expect(screen.queryByRole('toolbar', { name: 'Actions groupées' })).not.toBeInTheDocument()
    })
  })

  // AD-9 : « Déconnecter partout » absent de la ligne de l'administrateur connecté,
  // présent sur les autres — vérifié à travers le tableau (currentUserId → colonnes).
  it('« Déconnecter partout » : absent sur sa propre ligne, présent sur une autre', async () => {
    const user = userEvent.setup()
    renderTable({ currentUserId: 'u2' })
    const menuOf = (email: string) =>
      within(screen.getAllByText(email)[0].closest('tr')!).getByRole('button', { name: 'Actions du membre' })

    await user.click(menuOf('bob@example.com'))
    expect(await screen.findByRole('menuitem', { name: 'Ouvrir la fiche' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Déconnecter partout' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(menuOf('alice@example.com'))
    expect(await screen.findByRole('menuitem', { name: 'Déconnecter partout' })).toBeInTheDocument()
  })
})
