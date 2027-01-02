import type { ReactElement, ReactNode } from 'react'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { render as rtlRender, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { HoursImpact } from '@timepick/shared'
import { SlotDeleteDialog } from '../SlotDeleteDialog'
import type { Slot } from '@/types/slot'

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

/** Rendu sous un QueryClient propre ; `rerender` garde le même. */
function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return rtlRender(ui, { wrapper })
}

beforeEach(() => {
  vi.clearAllMocks()
  apiGet.mockResolvedValue(impactResponse(0, 0))
})

// Mock des primitives AlertDialog (Radix) : on rend les enfants quand `open`,
// les boutons en <button> natifs. La logique conditionnelle de wording du
// composant (titre/corps/bouton/motif) s'exécute telle quelle.
vi.mock('@/components/ui/alert-dialog', () => ({
  AlertDialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => (
    <div data-testid="alert-dialog-root">{open ? children : null}</div>
  ),
  AlertDialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AlertDialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AlertDialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AlertDialogTitle: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <h2 className={className}>{children}</h2>
  ),
  AlertDialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
  AlertDialogAction: ({ children, onClick, disabled }: { children: React.ReactNode; onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void; disabled?: boolean }) => (
    <button onClick={onClick} disabled={disabled}>{children}</button>
  ),
  AlertDialogCancel: ({ children, disabled }: { children: React.ReactNode; disabled?: boolean }) => (
    <button disabled={disabled}>{children}</button>
  ),
}))

vi.mock('lucide-react', () => ({
  AlertTriangle: ({ className }: { className?: string }) => <span data-testid="alert-triangle" className={className} />,
}))

const makeSlot = (currentBookings: number): Slot => ({
  id: 'slot-1',
  eventId: 'event-1',
  startTime: '2026-06-15T09:00:00.000Z',
  endTime: '2026-06-15T11:00:00.000Z',
  capacity: 5,
  currentBookings,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  cancelledAt: null,
  cancellationReason: null,
  hourTypeId: null,
})

const baseProps = {
  open: true,
  onOpenChange: vi.fn(),
  onConfirm: vi.fn(),
}

describe('SlotDeleteDialog — wording conditionnel au nombre d\'inscrits', () => {
  describe('0 inscrit → suppression définitive', () => {
    it('affiche le titre « Supprimer définitivement », « irréversible », sans champ motif', () => {
      render(<SlotDeleteDialog {...baseProps} slot={makeSlot(0)} />)

      expect(screen.getByText(/Supprimer définitivement ce créneau/)).toBeInTheDocument()
      expect(screen.getByText(/Cette action est irréversible/)).toBeInTheDocument()
      // Pas de wording d'annulation, pas de champ motif.
      expect(screen.queryByText(/Annuler ce créneau/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Motif d.?annulation/i)).not.toBeInTheDocument()
      // Bouton d'action « Supprimer ».
      expect(screen.getByRole('button', { name: 'Supprimer' })).toBeInTheDocument()
    })
  })

  describe('≥1 inscrit → annulation (soft-delete)', () => {
    it('au singulier (1 inscrit) : titre « Annuler ce créneau ? », réservation conservée, champ motif', () => {
      render(<SlotDeleteDialog {...baseProps} slot={makeSlot(1)} />)

      expect(screen.getByText(/Annuler ce créneau/)).toBeInTheDocument()
      expect(screen.getByText(/sa réservation est conservée/)).toBeInTheDocument()
      expect(screen.getByText(/Motif d.?annulation/i)).toBeInTheDocument()
      // Pas de wording de suppression définitive.
      expect(screen.queryByText(/Supprimer définitivement/)).not.toBeInTheDocument()
      // Bouton d'action « Annuler le créneau ».
      expect(screen.getByRole('button', { name: 'Annuler le créneau' })).toBeInTheDocument()
    })

    it('au pluriel (2 inscrits) : décompte + réservations conservées + champ motif', () => {
      render(<SlotDeleteDialog {...baseProps} slot={makeSlot(2)} />)

      expect(screen.getByText(/Annuler ce créneau/)).toBeInTheDocument()
      expect(screen.getByText('2')).toBeInTheDocument()
      expect(screen.getByText(/leurs réservations sont conservées/)).toBeInTheDocument()
      expect(screen.getByText(/Motif d.?annulation/i)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Annuler le créneau' })).toBeInTheDocument()
    })
  })

  it('reflète l\'état de chargement (isDeleting) selon le cas', () => {
    const { rerender } = render(<SlotDeleteDialog {...baseProps} slot={makeSlot(0)} isDeleting />)
    expect(screen.getByRole('button', { name: 'Suppression...' })).toBeInTheDocument()

    rerender(<SlotDeleteDialog {...baseProps} slot={makeSlot(2)} isDeleting />)
    expect(screen.getByRole('button', { name: 'Annulation...' })).toBeInTheDocument()
  })
})

describe('SlotDeleteDialog — reset du motif à la fermeture', () => {
  it('vide le motif quand la dialog se ferme, évitant la fuite entre créneaux', () => {
    const { rerender } = render(<SlotDeleteDialog {...baseProps} open slot={makeSlot(1)} />)

    const textarea = screen.getByRole('textbox')
    fireEvent.change(textarea, { target: { value: 'Salle indisponible' } })
    expect(textarea).toHaveValue('Salle indisponible')

    // Fermeture pilotée par le parent (open=false), puis réouverture pour un autre
    // créneau : le champ doit repartir vide.
    rerender(<SlotDeleteDialog {...baseProps} open={false} slot={makeSlot(1)} />)
    rerender(<SlotDeleteDialog {...baseProps} open slot={makeSlot(2)} />)

    expect(screen.getByRole('textbox')).toHaveValue('')
  })
})

describe('SlotDeleteDialog — avertissement d’heures réalisées (FR78)', () => {
  it('annuler un créneau terminé à inscrits présents affiche les heures qui disparaîtront', async () => {
    apiGet.mockResolvedValue(impactResponse(4080, 2))
    render(<SlotDeleteDialog {...baseProps} slot={makeSlot(2)} />)

    expect(await screen.findByText('68h')).toBeInTheDocument()
    expect(screen.getByText(/2 participations passées ne compteront plus/)).toBeInTheDocument()
    expect(apiGet).toHaveBeenCalledWith('/admin/hours/impact', { params: { slotIds: 'slot-1' } })
  })

  it('n’affiche aucun avertissement d’heures sans heures réalisées', async () => {
    render(<SlotDeleteDialog {...baseProps} slot={makeSlot(2)} />)

    const button = screen.getByRole('button', { name: 'Annuler le créneau' })
    await waitFor(() => expect(button).toBeEnabled())
    expect(screen.queryByText(/disparaîtr/)).not.toBeInTheDocument()
  })

  it('exige la confirmation : action désactivée tant que le chiffre n’est pas lu', async () => {
    const onConfirm = vi.fn()
    const pending = Promise.withResolvers<ImpactResponse>()
    apiGet.mockReturnValue(pending.promise)
    render(<SlotDeleteDialog {...baseProps} onConfirm={onConfirm} slot={makeSlot(1)} />)

    const button = screen.getByRole('button', { name: 'Annuler le créneau' })
    expect(button).toBeDisabled()
    expect(screen.getByText('Vérification des heures concernées…')).toBeInTheDocument()
    fireEvent.click(button)
    expect(onConfirm).not.toHaveBeenCalled()

    pending.resolve(impactResponse(210, 1))
    expect(await screen.findByText('3h30')).toBeInTheDocument()
    await waitFor(() => expect(button).toBeEnabled())
    expect(onConfirm).not.toHaveBeenCalled()

    fireEvent.click(button)
    expect(onConfirm).toHaveBeenCalledWith('slot-1', undefined, true)
  })

  it('relit l’impact à chaque ouverture, sans présenter l’ancien chiffre comme actuel', async () => {
    apiGet.mockResolvedValueOnce(impactResponse(210, 1))
    const { rerender } = render(<SlotDeleteDialog {...baseProps} slot={makeSlot(1)} />)
    expect(await screen.findByText('3h30')).toBeInTheDocument()

    // Fermeture puis réouverture sur le même créneau : nouvelle lecture.
    rerender(<SlotDeleteDialog {...baseProps} open={false} slot={makeSlot(1)} />)
    const pending = Promise.withResolvers<ImpactResponse>()
    apiGet.mockReturnValueOnce(pending.promise)
    rerender(<SlotDeleteDialog {...baseProps} slot={makeSlot(1)} />)

    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('button', { name: 'Annuler le créneau' })).toBeDisabled()
    expect(screen.getByText('Vérification des heures concernées…')).toBeInTheDocument()
    expect(screen.queryByText(/3h30/)).not.toBeInTheDocument()

    // Relecture échouée : l'ancien chiffre reste masqué, l'échec est dit.
    pending.reject(new Error('Network Error'))
    expect(await screen.findByText(/n'ont pas pu être vérifiées/)).toBeInTheDocument()
    expect(screen.queryByText(/3h30/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Annuler le créneau' })).toBeEnabled()
  })
})
