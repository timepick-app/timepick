import type { ReactElement } from 'react'
import { render as rtlRender, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { HoursImpact } from '@timepick/shared'
import { DeleteConfirmModal } from '../DeleteConfirmModal'
import type { User } from '../../types/user'

// Le vrai `useHoursImpact` tourne : seule la couche HTTP est simulée.
vi.mock('@/services/api', () => ({ default: { get: vi.fn() } }))

import api from '@/services/api'

const apiGet = vi.mocked(api.get)

interface ImpactResponse {
  data: { data: HoursImpact }
}

/** Réponse de `GET /admin/hours/impact`. */
const impactResponse = (minutes: number, bookings: number): ImpactResponse => ({
  data: {
    data: {
      hourTypes: [{ id: 'ht-1', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }],
      realized: [{ hourTypeId: 'ht-1', total: { minutes, hours: Math.round((minutes / 60) * 100) / 100 } }],
      bookings,
      entries: 0,
      pending: [],
      pendingEntries: 0,
    },
  },
})

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

/** Bouton de confirmation, une fois les heures concernées lues. */
async function readyConfirmButton() {
  const button = screen.getByRole('button', { name: 'Supprimer' })
  await waitFor(() => expect(button).toBeEnabled())
  return button
}

const mockUser: User = {
  id: '123',
  email: 'test@example.com',
  firstName: 'Test',
  lastName: 'User',
  role: 'user',
  createdAt: '2026-01-01T00:00:00Z',
  bookingCount: 3
}

const mockUserNoBookings: User = {
  ...mockUser,
  bookingCount: 0
}

describe('DeleteConfirmModal', () => {
  const mockOnConfirm = vi.fn()
  const mockOnCancel = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    apiGet.mockResolvedValue(impactResponse(0, 0))
  })

  it('renders confirmation title', () => {
    render(
      <DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />
    )
    expect(screen.getByText('Confirmer la suppression')).toBeInTheDocument()
  })

  it('nomme le membre et donne son adresse', () => {
    render(
      <DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />
    )
    expect(screen.getByRole('alertdialog')).toHaveTextContent(`le membre ${mockUser.firstName} ${mockUser.lastName}, test@example.com ?`)
  })

  it('shows booking count warning when user has bookings', () => {
    render(
      <DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />
    )
    expect(screen.getByText(/3 réservations, qui seront également supprimées/)).toBeInTheDocument()
  })

  it('does not show booking warning when user has no bookings', () => {
    render(
      <DeleteConfirmModal user={mockUserNoBookings} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />
    )
    expect(screen.queryByText(/réservations, qui seront également supprimées/)).not.toBeInTheDocument()
  })

  it('shows irreversibility warning', () => {
    render(
      <DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />
    )
    expect(screen.getByText('Cette action est irréversible.')).toBeInTheDocument()
  })

  it('calls onCancel when cancel button clicked', () => {
    render(
      <DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />
    )
    fireEvent.click(screen.getByText('Fermer'))
    expect(mockOnCancel).toHaveBeenCalled()
  })

  it('calls onConfirm when delete button clicked', async () => {
    mockOnConfirm.mockResolvedValue(undefined)
    render(
      <DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />
    )
    fireEvent.click(await readyConfirmButton())

    await waitFor(() => {
      expect(mockOnConfirm).toHaveBeenCalled()
    })
  })

  it('shows loading state during deletion', async () => {
    mockOnConfirm.mockImplementation(() => new Promise(resolve => setTimeout(resolve, 100)))
    render(
      <DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />
    )

    fireEvent.click(await readyConfirmButton())
    expect(await screen.findByText('Suppression...')).toBeInTheDocument()
  })

  it('disables buttons during loading', async () => {
    mockOnConfirm.mockImplementation(() => new Promise(resolve => setTimeout(resolve, 100)))
    render(
      <DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />
    )

    fireEvent.click(await readyConfirmButton())

    await waitFor(() => {
      expect(screen.getByText('Fermer')).toBeDisabled()
    })
  })

  it('resets loading and keeps modal open when deletion fails', async () => {
    mockOnConfirm.mockRejectedValue(new Error('Deletion failed'))
    render(
      <DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />
    )

    fireEvent.click(await readyConfirmButton())

    await waitFor(() => {
      // Loading label disappears once finally block runs
      expect(screen.getByText('Supprimer')).toBeInTheDocument()
    })
    // Modal stays open: onCancel must NOT have been invoked
    expect(mockOnCancel).not.toHaveBeenCalled()
  })

  it('respects external isLoading prop', () => {
    render(
      <DeleteConfirmModal
        user={mockUser}
        onConfirm={mockOnConfirm}
        onCancel={mockOnCancel}
        isLoading={true}
      />
    )

    expect(screen.getByText('Suppression...')).toBeInTheDocument()
    expect(screen.getByText('Fermer')).toBeDisabled()
  })

  it('handles users with null name', () => {
    const userWithoutName: User = {
      ...mockUser,
      firstName: null,
      lastName: null,
      bookingCount: 0
    }

    render(
      <DeleteConfirmModal user={userWithoutName} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />
    )

    expect(screen.getByRole('alertdialog')).toHaveTextContent('le membre test@example.com ?')
  })

  describe('avertissement d’heures réalisées (FR78)', () => {
    it('demande l’impact du membre et affiche les heures qui disparaîtront', async () => {
      apiGet.mockResolvedValue(impactResponse(750, 5))
      render(<DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />)

      expect(await screen.findByText('12h30')).toBeInTheDocument()
      expect(
        screen.getByText('5 participations passées ne compteront plus dans le tableau des heures, les exports et Mon agenda.'),
      ).toBeInTheDocument()
      expect(apiGet).toHaveBeenCalledWith('/admin/hours/impact', { params: { userIds: '123' } })
    })

    it('n’affiche aucun avertissement d’heures sans heures réalisées', async () => {
      render(<DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />)

      await readyConfirmButton()
      expect(screen.queryByText(/disparaîtr/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Vérification des heures/)).not.toBeInTheDocument()
    })

    it('exige la confirmation : rien n’est supprimé avant le chiffre, puis avant le clic', async () => {
      const pending = Promise.withResolvers<ImpactResponse>()
      apiGet.mockReturnValue(pending.promise)
      mockOnConfirm.mockResolvedValue(undefined)
      render(<DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />)

      const button = screen.getByRole('button', { name: 'Supprimer' })
      expect(button).toBeDisabled()
      expect(screen.getByText('Vérification des heures concernées…')).toBeInTheDocument()
      fireEvent.click(button)
      expect(mockOnConfirm).not.toHaveBeenCalled()

      pending.resolve(impactResponse(60, 1))
      expect(await screen.findByText('1h')).toBeInTheDocument()
      expect(
        screen.getByText('1 participation passée ne comptera plus dans le tableau des heures, les exports et Mon agenda.'),
      ).toBeInTheDocument()
      expect(mockOnConfirm).not.toHaveBeenCalled()

      fireEvent.click(await readyConfirmButton())
      await waitFor(() => expect(mockOnConfirm).toHaveBeenCalledTimes(1))
    })

    it('signale un échec de lecture sans bloquer la suppression', async () => {
      apiGet.mockRejectedValue(new Error('Network Error'))
      render(<DeleteConfirmModal user={mockUser} onConfirm={mockOnConfirm} onCancel={mockOnCancel} />)

      expect(await screen.findByText(/n'ont pas pu être vérifiées/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Supprimer' })).toBeEnabled()
    })
  })
})

