import { render as rtlRender, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { UserModal } from '../UserModal'
import type { UserWithBookings } from '../../types/user'
import { MemoryRouter } from 'react-router-dom'

// Mock de l'API
vi.mock('../../services/api', () => ({
  default: {
    get: vi.fn()
  }
}))

import api from '../../services/api'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

const mockUser: UserWithBookings = {
  id: '123',
  email: 'test@example.com',
  firstName: 'Test',
  lastName: 'User',
  phone: '+33612345678',
  role: 'user',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  bookingCount: 2,
  bookings: [
    {
      id: 'b1',
      slotId: 's1',
      eventId: 'event-1',
      eventName: 'Fête de la musique',
      // 15 janvier 09:00 → 10:00 à Paris (CET, UTC+1).
      startTime: '2026-01-15T08:00:00Z',
      endTime: '2026-01-15T09:00:00Z',
      createdAt: '2026-01-10T00:00:00Z'
    },
    {
      id: 'b2',
      slotId: 's2',
      eventId: 'event-2',
      eventName: 'Vendanges nocturnes',
      startTime: '2026-01-20T13:00:00Z',
      endTime: '2026-01-20T14:00:00Z',
      createdAt: '2026-01-10T00:00:00Z'
    }
  ]
}

const get = vi.mocked(api.get)

/** Ouvre la fiche ; la liste ne connaît pas les réservations. */
function open(user: UserWithBookings = mockUser) {
  const { bookings, ...known } = user
  get.mockResolvedValue({ data: { ...known, bookings } })
  const onClose = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  rtlRender(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <UserModal mode="view" user={known} currentUser={null} onSave={vi.fn()} onClose={onClose} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { onClose }
}
/** Valeur affichée en face d'un libellé. */
const valueOf = (label: string) => screen.getByText(label).nextElementSibling

describe('Fiche membre en lecture', () => {
  beforeEach(() => vi.clearAllMocks())

  it('montre ce que la liste connaît déjà, puis les réservations', async () => {
    open()
    expect(screen.getByRole('dialog', { name: 'Test User' })).toBeInTheDocument()
    expect(screen.getByText('test@example.com')).toBeInTheDocument()
    expect(screen.getByText('TU')).toBeInTheDocument()
    expect(screen.getByText('Membre')).toBeInTheDocument()
    expect(screen.getByText('Chargement…')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Réservations (2)' })).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/admin/users/123')
  })

  it('rôle administrateur et membre sans nom', () => {
    open({ ...mockUser, role: 'admin', firstName: null, lastName: null })
    expect(screen.getByText('Administrateur')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Sans nom' })).toBeInTheDocument()
  })

  it('dit ce qui manque au lieu de le masquer', () => {
    open({ ...mockUser, phone: null, profession: null, informations: null, groups: [] })
    expect(valueOf('Groupes')).toHaveTextContent('Aucun groupe')
    for (const label of ['Téléphone', 'Profession', 'Informations']) expect(valueOf(label)).toHaveTextContent('Non renseigné')
  })

  it('montre les informations renseignées', () => {
    open({
      ...mockUser,
      profession: 'Comptable',
      informations: 'Notes importantes',
      groups: [{ id: 'g1', name: 'Fêtes' }, { id: 'g2', name: 'Jardin' }],
    })
    expect(valueOf('Groupes')).toHaveTextContent('Fêtes, Jardin')
    expect(valueOf('Téléphone')).toHaveTextContent('+33612345678')
    expect(valueOf('Profession')).toHaveTextContent('Comptable')
    expect(valueOf('Informations')).toHaveTextContent('Notes importantes')
  })

  it('réservations : date, horaires et lien vers l’événement', async () => {
    open()
    expect(await screen.findByRole('link', { name: 'Fête de la musique' })).toHaveAttribute('href', '/admin/events/event-1/edit')
    expect(screen.getByText(/15 janv\. · 09:00 → 10:00/)).toBeInTheDocument()
    expect(screen.getByText(/20 janv\. · 14:00 → 15:00/)).toBeInTheDocument()
  })

  it('réservation multi-jours : les deux dates reliées par la flèche', async () => {
    open({
      ...mockUser,
      // 17 juin 22:00 → 18 juin 05:00 à Paris (CEST, UTC+2).
      bookings: [{ ...mockUser.bookings[0], startTime: '2026-06-17T20:00:00Z', endTime: '2026-06-18T03:00:00Z' }],
    })
    expect(await screen.findByText(/17 juin 22:00 → 18 juin 05:00/)).toBeInTheDocument()
  })

  it('aucune réservation', async () => {
    open({ ...mockUser, bookings: [] })
    expect(await screen.findByText('Aucune réservation')).toBeInTheDocument()
  })

  // 404 plat, sans code : le message serveur n'atteint pas l'écran.
  it('échec du chargement : phrase de l’appelant, informations connues gardées, nouvel essai', async () => {
    get.mockRejectedValueOnce({ response: { data: { error: 'Utilisateur non trouvé' } } })
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('Le chargement des réservations a échoué. Réessayez.')
    expect(screen.queryByText('Utilisateur non trouvé')).not.toBeInTheDocument()
    expect(valueOf('Téléphone')).toHaveTextContent('+33612345678')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByText('Fête de la musique')).toBeInTheDocument()
  })

  it('Échap ferme la fiche', async () => {
    const { onClose } = open()
    await userEvent.setup().keyboard('{Escape}')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })
})
