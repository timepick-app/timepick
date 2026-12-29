import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { UserMultiSelect } from '../UserMultiSelect'
import type { User } from '../../../hooks/useEvents'

// Mock du hook useUsers
vi.mock('../../../hooks/useUsers', () => ({
  useUsers: vi.fn()
}))

import { useUsers } from '../../../hooks/useUsers'

// Wrapper pour React Query
const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false }
    }
  })

  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      {children}
    </QueryClientProvider>
  )
}

const mockUsers: User[] = [
  { id: '1', email: 'alice@test.com', firstName: 'Alice', lastName: 'Dupont', role: 'user', createdAt: '2026-01-19T10:00:00Z' },
  { id: '2', email: 'bob@test.com', firstName: 'Bob', lastName: 'Martin', role: 'user', createdAt: '2026-01-19T10:00:00Z' },
  { id: '3', email: 'charlie@test.com', firstName: 'Charlie', lastName: 'Durand', role: 'admin', createdAt: '2026-01-19T10:00:00Z' }
]

describe('UserMultiSelect', () => {
  const mockOnSelectionChange = vi.fn()
  const defaultProps = {
    selectedUserIds: [],
    onSelectionChange: mockOnSelectionChange
  }

  beforeEach(() => {
    vi.clearAllMocks()
    // Mock useUsers pour retourner des utilisateurs par défaut
    vi.mocked(useUsers).mockReturnValue({
      users: mockUsers,
      loading: false,
      error: null,
      pagination: null,
      refetch: vi.fn(),
      createUser: vi.fn(),
      updateUser: vi.fn()
    } as unknown as ReturnType<typeof useUsers>)
  })

  it('affiche la liste des utilisateurs', () => {
    const wrapper = createWrapper()
    render(<UserMultiSelect {...defaultProps} />, { wrapper })

    expect(screen.getByText('Alice Dupont')).toBeInTheDocument()
    expect(screen.getByText('alice@test.com')).toBeInTheDocument()
    expect(screen.getByText('Bob Martin')).toBeInTheDocument()
    expect(screen.getByText('Charlie Durand')).toBeInTheDocument()
  })

  it('liste non chargée : dit l’erreur et propose de réessayer', async () => {
    const refetch = vi.fn()
    vi.mocked(useUsers).mockReturnValue({
      users: [], loading: false, error: 'panne', refetch,
    } as unknown as ReturnType<typeof useUsers>)
    render(<UserMultiSelect {...defaultProps} selectedUserIds={['1']} />, { wrapper: createWrapper() })

    expect(screen.getByRole('alert')).toHaveTextContent("La liste des membres n'a pas pu être chargée.")
    expect(screen.queryByText('Les invités apparaîtront ici')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(refetch).toHaveBeenCalled()
  })

  it('permet de sélectionner des utilisateurs', async () => {
    const user = userEvent.setup()
    const wrapper = createWrapper()
    render(<UserMultiSelect {...defaultProps} />, { wrapper })

    const aliceCheckbox = screen.getByLabelText(/Alice Dupont/i)
    await user.click(aliceCheckbox)

    expect(mockOnSelectionChange).toHaveBeenCalledWith(['1'])
  })

  it('permet de désélectionner des utilisateurs', async () => {
    const user = userEvent.setup()
    const wrapper = createWrapper()
    render(<UserMultiSelect {...defaultProps} selectedUserIds={['1', '2']} />, { wrapper })

    const aliceCheckbox = screen.getByLabelText(/Alice Dupont/i)
    await user.click(aliceCheckbox)

    expect(mockOnSelectionChange).toHaveBeenCalledWith(['2'])
  })

  it.each([
    ['nom', 'Bob', 'Bob Martin', ['Alice Dupont', 'Charlie Durand']],
    ['email', 'alice@test.com', 'Alice Dupont', ['Bob Martin']],
  ])('permet la recherche par %s', (_label, query, shown, hidden) => {
    const wrapper = createWrapper()
    render(<UserMultiSelect {...defaultProps} />, { wrapper })

    const searchInput = screen.getByPlaceholderText(/Rechercher/i)
    fireEvent.change(searchInput, { target: { value: query } })

    expect(screen.getByText(shown)).toBeInTheDocument()
    for (const name of hidden) {
      expect(screen.queryByText(name)).not.toBeInTheDocument()
    }
  })

  it('« Sélectionner les N affichés » sélectionne tous les utilisateurs visibles', () => {
    const wrapper = createWrapper()
    render(<UserMultiSelect {...defaultProps} />, { wrapper })

    const selectAllButton = screen.getByRole('button', { name: 'Sélectionner les 3 affichés' })
    fireEvent.click(selectAllButton)

    expect(mockOnSelectionChange).toHaveBeenCalled()
    const selectedIds = mockOnSelectionChange.mock.calls[0][0]
    expect(selectedIds).toHaveLength(3)
    expect(selectedIds).toContain('1')
    expect(selectedIds).toContain('2')
    expect(selectedIds).toContain('3')
  })

  it('« Désélectionner les N affichés » désélectionne tous les utilisateurs visibles', () => {
    const wrapper = createWrapper()
    render(<UserMultiSelect {...defaultProps} selectedUserIds={['1', '2', '3']} />, { wrapper })

    const deselectAllButton = screen.getByRole('button', { name: 'Désélectionner les 3 affichés' })
    fireEvent.click(deselectAllButton)

    expect(mockOnSelectionChange).toHaveBeenCalledWith([])
  })

  it('dit combien de personnes sont sélectionnées', () => {
    const wrapper = createWrapper()
    const { rerender } = render(<UserMultiSelect {...defaultProps} selectedUserIds={['1']} />, { wrapper })
    const count = screen.getByText('1 personne sélectionnée').parentElement
    expect(count).toHaveTextContent('1 personne sélectionnée sur 3')
    rerender(<UserMultiSelect {...defaultProps} selectedUserIds={['1', '2']} />)
    expect(count).toHaveTextContent('2 personnes sélectionnées sur 3')
  })

  it('« Voir la sélection » n’affiche que les cochés ; une personne décochée reste en place', () => {
    const wrapper = createWrapper()
    const { rerender } = render(<UserMultiSelect {...defaultProps} />, { wrapper })
    expect(screen.queryByRole('button', { name: 'Voir la sélection' })).not.toBeInTheDocument()

    rerender(<UserMultiSelect {...defaultProps} selectedUserIds={['1', '2']} />)
    fireEvent.change(screen.getByPlaceholderText(/Rechercher/i), { target: { value: 'Alice' } })
    fireEvent.click(screen.getByRole('button', { name: 'Voir la sélection' }))
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    expect(screen.queryByText('Charlie Durand')).not.toBeInTheDocument()

    rerender(<UserMultiSelect {...defaultProps} selectedUserIds={['1']} />)
    expect(screen.getByLabelText(/Bob Martin/)).not.toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: 'Revenir à la liste complète' }))
    expect(screen.getAllByRole('checkbox')).toHaveLength(3)
  })

  it('affiche "Aucun invité trouvé" quand la recherche ne retourne rien', () => {
    const wrapper = createWrapper()
    render(<UserMultiSelect {...defaultProps} />, { wrapper })

    const searchInput = screen.getByPlaceholderText(/Rechercher/i)
    fireEvent.change(searchInput, { target: { value: 'Inexistant' } })

    expect(screen.getByText('Aucun invité trouvé')).toBeInTheDocument()
  })

  it('affiche "Les invités apparaîtront ici" quand la liste est vide', () => {
    const wrapper = createWrapper()
    vi.mocked(useUsers).mockReturnValue({
      users: [],
      loading: false,
      error: null,
      pagination: null,
      refetch: vi.fn(),
      createUser: vi.fn(),
      updateUser: vi.fn()
    } as unknown as ReturnType<typeof useUsers>)

    render(<UserMultiSelect {...defaultProps} />, { wrapper })

    expect(screen.getByText('Les invités apparaîtront ici')).toBeInTheDocument()
  })

  it('désactive les contrôles quand disabled est true', () => {
    const wrapper = createWrapper()
    render(<UserMultiSelect {...defaultProps} disabled />, { wrapper })

    const searchInput = screen.getByPlaceholderText(/Rechercher/i)
    expect(searchInput).toBeDisabled()

    const selectAllButton = screen.getByRole('button', { name: 'Sélectionner les 3 affichés' })
    expect(selectAllButton).toBeDisabled()
  })
})

describe('UserMultiSelect - État de chargement', () => {
  const mockOnSelectionChange = vi.fn()
  const defaultProps = {
    selectedUserIds: [],
    onSelectionChange: mockOnSelectionChange
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('affiche un état de chargement', () => {
    const wrapper = createWrapper()
    // Configurer le mock pour l'état de chargement AVANT le render
    vi.mocked(useUsers).mockReturnValue({
      users: undefined,
      loading: true,
      error: null,
      pagination: null,
      refetch: vi.fn(),
      createUser: vi.fn(),
      updateUser: vi.fn()
    } as unknown as ReturnType<typeof useUsers>)

    render(<UserMultiSelect {...defaultProps} />, { wrapper })

    expect(screen.getByText('Chargement...')).toBeInTheDocument()
  })
})
