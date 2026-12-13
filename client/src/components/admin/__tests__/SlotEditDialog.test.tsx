import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SlotEditDialog } from '../SlotEditDialog'
import type { AdminRosterEntry } from '@timepick/shared'
import type { Slot } from '@/types/slot'
import * as useAdminSlotsModule from '../../../hooks/useAdminSlots'
import * as useInvitationStatusModule from '../../../hooks/useInvitationStatus'
import { toast } from 'sonner'
import api from '@/services/api'
import { orgDayOf, setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée
// explicitement. Le formulaire lit et saisit dans le fuseau de l'organisation :
// les fixtures sont des instants à décalage, les attendus des heures de Paris.
setOrgTimezone('Europe/Paris')

// Mock du hook useAdminSlots avec factory inline
vi.mock('../../../hooks/useAdminSlots', () => ({
  useAdminSlots: vi.fn(),
}))

// Mock du hook useInvitationStatus — par défaut aucun invité (pas de warning)
vi.mock('../../../hooks/useInvitationStatus', () => ({
  useInvitationStatus: vi.fn(),
}))

// Types d'heures : un seul par défaut (aucun champ rendu) ; les tests du type en posent deux.
// Le lecteur de reclassement reste réel : son contrat d'API (URL, paramètre,
// enveloppe `data.data`) est vérifié par `api.get` dans les tests du type.
const hourTypesMock = vi.hoisted(() => ({
  list: [{ id: 'ht-default', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }] as import('@timepick/shared').HourType[],
}))
vi.mock('@/hooks/useHourTypes', () => ({ useHourTypes: () => ({ data: hourTypesMock.list }) }))
vi.mock('@/hooks/useEvents', () => ({ useEventDetails: () => ({ data: { id: 'event-456', hourTypeId: 'ht-default' } }) }))

// Avertissement d'heures du dialogue de suppression : aucune heure en jeu ici
// (cas chiffrés dans SlotDeleteDialog.test).
vi.mock('@/services/api', () => ({
  default: { get: vi.fn(async () => ({ data: { data: { hourTypes: [{ id: 'ht-1', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }], realized: [{ hourTypeId: 'ht-1', total: { minutes: 0, hours: 0 } }], bookings: 0, entries: 0 } } })) },
}))

// Mock SheetShell : évite la chaîne d'import @/components/ui/sheet non résolue en test
vi.mock('../../SheetShell', () => ({
  SheetShell: ({ children, footer, open, title, headerAside }: {
    children: React.ReactNode
    footer?: React.ReactNode
    open: boolean
    title: React.ReactNode
    headerAside?: React.ReactNode
    onInteractOutside?: (e: Event) => void
    onEscapeKeyDown?: (e: KeyboardEvent) => void
  }) => open ? (
    <div role="dialog" aria-label={typeof title === 'string' ? title : 'dialog'}>
      <div>
        <h2>{title}</h2>
        {headerAside}
      </div>
      {children}
      {footer}
    </div>
  ) : null,
}))

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })

// 15 mars 2026, 10h00 → 12h00 à Paris (UTC+1).
const mockSlot: Slot = {
  id: 'slot-123',
  eventId: 'event-456',
  startTime: '2026-03-15T09:00:00Z',
  endTime: '2026-03-15T11:00:00Z',
  capacity: 5,
  currentBookings: 2,
  createdAt: '2026-01-19T10:00:00Z',
  updatedAt: '2026-01-19T10:00:00Z',
  cancelledAt: null,
  cancellationReason: null,
  hourTypeId: null,
}

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={createTestQueryClient()}>
    {children}
  </QueryClientProvider>
)

describe('SlotEditDialog', () => {
  const updateSlotMock = vi.fn()

  beforeEach(() => {
    // Reset mocks before each test
    vi.clearAllMocks()
    vi.mocked(useAdminSlotsModule.useAdminSlots).mockReturnValue({
      updateSlot: updateSlotMock,
      isUpdating: false,
      slots: [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
      createSlot: vi.fn(),
      isCreating: false,
      deleteSlot: vi.fn(),
      deleteSlotAsync: vi.fn().mockResolvedValue(undefined),
      isDeleting: false,
    } as unknown as ReturnType<typeof useAdminSlotsModule.useAdminSlots>)
    vi.mocked(useInvitationStatusModule.useInvitationStatus).mockReturnValue({ users: [] } as never)
  })

  it('devrait rendre le dialog avec les valeurs du créneau pré-remplies', () => {
    render(
      <SlotEditDialog
        slot={mockSlot}
        open={true}
        onOpenChange={vi.fn()}
      />,
      { wrapper }
    )

    // Vérifier que le titre est affiché
    expect(screen.getByText('Modifier le créneau')).toBeInTheDocument()

    // Vérifier que les champs sont pré-remplis avec les valeurs du slot
    // La conversion ISO vers datetime-local utilise l'heure locale du navigateur
    // Les valeurs dépendent du fuseau horaire du système
    const startInput = screen.getByLabelText(/Date et heure de début/)
    expect(startInput).toHaveTextContent('15 mars 2026')

    const endInput = screen.getByLabelText(/Date et heure de fin/)
    expect(endInput).toHaveTextContent('15 mars 2026')

    const capacityInput = screen.getByLabelText(/Capacité/)
    expect(capacityInput).toHaveValue(5)
  })

  it('indique le plancher de capacité (inscrits actuels) en édition', () => {
    render(
      <SlotEditDialog slot={mockSlot} open onOpenChange={vi.fn()} />,
      { wrapper }
    )

    // Indication neutre (pas une alerte) + champ borné silencieusement au plancher.
    expect(screen.getByText(/Minimum : 2 \(inscrits actuels\)/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Capacité/i)).toHaveAttribute('min', '2')
    // Le bandeau alarmiste a été retiré (redondant avec le roster).
    expect(screen.queryByText(/ne peut pas être inférieure/i)).not.toBeInTheDocument()
  })

  it("n'affiche pas de plancher et borne à 1 sans réservation", () => {
    const slotWithoutBookings: Slot = {
      ...mockSlot,
      currentBookings: 0,
    }

    render(
      <SlotEditDialog slot={slotWithoutBookings} open onOpenChange={vi.fn()} />,
      { wrapper }
    )

    expect(screen.queryByText(/Minimum/i)).not.toBeInTheDocument()
    expect(screen.getByLabelText(/Capacité/i)).toHaveAttribute('min', '1')
  })

  it('recale la fin en conservant la durée quand le début passe après la fin', async () => {
    // 09h00 → 11h00 à Paris : durée 2h.
    const slot: Slot = { ...mockSlot, startTime: '2026-03-15T08:00:00Z', endTime: '2026-03-15T10:00:00Z' }
    render(<SlotEditDialog slot={slot} open={true} onOpenChange={vi.fn()} />, { wrapper })

    const user = userEvent.setup({ pointerEventsCheck: 0 })
    await user.click(screen.getByLabelText(/Date et heure de début/))
    await user.click(
      within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '14' })
    )
    await user.keyboard('{Escape}')

    // Début 14:00 + durée 2h → fin 16:00 (durée CONSERVÉE, pas un +1h fixe).
    expect(screen.getByLabelText(/Date et heure de fin/)).toHaveTextContent('16:00')
    expect(
      screen.getByText(/Fin ajustée automatiquement à 16:00 \(durée conservée\)/)
    ).toBeInTheDocument()
    // Le champ de fin décrit par la note de recalage puis par la mention FR86
    // (organisation à Paris, process à New York).
    expect(screen.getByLabelText(/Date et heure de fin/)).toHaveAttribute(
      'aria-describedby',
      'edit-end-autoadjust edit-hours-note',
    )
    // L'erreur de plage a disparu et le submit est réactivé.
    expect(screen.queryByText(/doit être après le début/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enregistrer' })).not.toBeDisabled()
  })

  it("note l'ajustement avec la date quand la fin bascule au lendemain", async () => {
    // 09h15 → 10h45 à Paris, durée 1h30 : avancé tard le soir, le recalage franchit minuit.
    const slot: Slot = { ...mockSlot, startTime: '2026-03-15T08:15:00Z', endTime: '2026-03-15T09:45:00Z' }
    render(<SlotEditDialog slot={slot} open={true} onOpenChange={vi.fn()} />, { wrapper })

    const user = userEvent.setup({ pointerEventsCheck: 0 })
    await user.click(screen.getByLabelText(/Date et heure de début/))
    // Colonne Heures préserve les minutes (15) → début 23:15.
    await user.click(
      within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '23' })
    )
    await user.keyboard('{Escape}')

    // 23:15 + 1h30 → 00:45 le lendemain (16 mars) : la note inclut la date.
    expect(
      screen.getByText(/Fin ajustée automatiquement au 16 mars 2026 à 00:45 \(durée conservée\)/)
    ).toBeInTheDocument()
    // La plage devient multi-jours → badge présent.
    expect(screen.getByText(/Multi-jours/)).toBeInTheDocument()
  })

  it('devrait soumettre le formulaire avec les données modifiées', async () => {
    const onOpenChange = vi.fn()

    render(
      <SlotEditDialog
        slot={mockSlot}
        open={true}
        onOpenChange={onOpenChange}
      />,
      { wrapper }
    )

    const capacityInput = screen.getByLabelText(/Capacité/)
    const submitButton = screen.getByRole('button', { name: 'Enregistrer' })

    // Modifier la capacité - Utiliser fireEvent pour le changement
    fireEvent.change(capacityInput, { target: { value: '8' } })

    // Soumettre le formulaire
    await userEvent.click(submitButton)

    // Vérifier que updateSlot a été appelé avec le callback onSuccess
    expect(updateSlotMock).toHaveBeenCalledTimes(1)
    expect(updateSlotMock).toHaveBeenCalledWith('slot-123', {
      startTime: expect.any(String),
      endTime: expect.any(String),
      capacity: 8,
      notifyBookings: true, // Switch ON par défaut (slot avec inscrits)
      onSuccess: expect.any(Function), // Le callback onSuccess est maintenant passé
    })

    // Vérifier que le dialog se ferme après soumission (via le callback onSuccess)
    // Note: Le mock de updateSlot n'appelle pas le callback, donc onOpenChange n'est pas appelé
    // Pour tester complètement, il faudrait simuler l'appel du callback onSuccess
  })

  it('devrait fermer le dialog lors du clic sur Fermer', async () => {
    const onOpenChange = vi.fn()

    render(
      <SlotEditDialog
        slot={mockSlot}
        open={true}
        onOpenChange={onOpenChange}
      />,
      { wrapper }
    )

    const cancelButton = screen.getByRole('button', { name: 'Fermer' })
    await userEvent.click(cancelButton)

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('devrait avoir le bouton Enregistrer désactivé sans modifications, activé après modification', async () => {
    // En mode édition, le bouton est désactivé tant qu'aucune modification n'a été faite

    render(
      <SlotEditDialog
        slot={mockSlot}
        open={true}
        onOpenChange={vi.fn()}
      />,
      { wrapper }
    )

    // Le bouton "Enregistrer" est présent
    const submitButton = screen.getByRole('button', { name: 'Enregistrer' })
    expect(submitButton).toBeInTheDocument()

    // Par défaut, le bouton est désactivé (pas de modifications)
    expect(submitButton).toBeDisabled()

    // Faire une modification
    const capacityInput = screen.getByLabelText(/Capacité/i)
    await userEvent.clear(capacityInput)
    await userEvent.type(capacityInput, '5')

    // Maintenant le bouton est activé
    expect(submitButton).not.toBeDisabled()
  })

  describe('Inscrits et présence', () => {
    const aliceEntry: AdminRosterEntry = {
      bookingId: 'b1',
      userId: 'u1',
      name: 'Alice Bernard',
      isAbsent: false,
      isAccountable: true,
      attendanceChangedAt: null,
      attendanceChangedBy: null,
    }

    it('affiche le roster des inscrits en mode édition', () => {
      const slotWithRoster: Slot = { ...mockSlot, currentBookings: 1, roster: [aliceEntry] }

      render(
        <SlotEditDialog slot={slotWithRoster} open onOpenChange={vi.fn()} />,
        { wrapper }
      )

      expect(screen.getByRole('heading', { name: /Inscrits/ })).toBeInTheDocument()
      expect(screen.getByText('Alice Bernard')).toBeInTheDocument()
    })

    it("lit la présence dans la liste vivante, pas dans l'instantané pris à l'ouverture", () => {
      const snapshot: Slot = { ...mockSlot, currentBookings: 1, roster: [aliceEntry] }
      vi.mocked(useAdminSlotsModule.useAdminSlots).mockReturnValue({
        ...vi.mocked(useAdminSlotsModule.useAdminSlots)(mockSlot.eventId),
        slots: [{ ...snapshot, roster: [{ ...aliceEntry, isAbsent: true }] }],
      })

      render(<SlotEditDialog slot={snapshot} open onOpenChange={vi.fn()} />, { wrapper })

      expect(screen.getByText('Absent')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Rétablir la présence : Alice Bernard' })).toBeInTheDocument()
    })

    it("marque absent sans soumettre le formulaire du créneau", async () => {
      const setAttendance = vi.fn()
      vi.mocked(useAdminSlotsModule.useAdminSlots).mockReturnValue({
        ...vi.mocked(useAdminSlotsModule.useAdminSlots)(mockSlot.eventId),
        setAttendance,
      })
      const slotWithRoster: Slot = { ...mockSlot, currentBookings: 1, roster: [aliceEntry] }

      render(<SlotEditDialog slot={slotWithRoster} open onOpenChange={vi.fn()} />, { wrapper })
      await userEvent.click(screen.getByRole('button', { name: 'Marquer absent : Alice Bernard' }))

      expect(setAttendance).toHaveBeenCalledWith('b1', true, 'Alice Bernard')
      expect(updateSlotMock).not.toHaveBeenCalled()
    })

    it('masque le roster en mode création', () => {
      const newSlot: Slot = { ...mockSlot, id: 'new', currentBookings: 0 }

      render(<SlotEditDialog slot={newSlot} open onOpenChange={vi.fn()} />, { wrapper })

      expect(screen.queryByRole('heading', { name: /Inscrits/ })).not.toBeInTheDocument()
    })
  })

  describe('Story 12.3: Mode création via drag calendrier', () => {
    it('devrait détecter le mode création quand slot.id === "new"', () => {
      const newSlot: Slot = {
        ...mockSlot,
        id: 'new', // ID spécial pour la création
        currentBookings: 0,
      }

      render(
        <SlotEditDialog
          slot={newSlot}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      // Le titre doit indiquer la création
      expect(screen.getByText('Nouveau créneau')).toBeInTheDocument()
      expect(screen.queryByText('Modifier le créneau')).not.toBeInTheDocument()
    })

    it('devrait utiliser createSlot en mode création', () => {
      const createSlotMock = vi.fn()
      vi.mocked(useAdminSlotsModule.useAdminSlots).mockReturnValue({
        updateSlot: updateSlotMock,
        createSlot: createSlotMock,
        isCreating: false,
        isUpdating: false,
        slots: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
        deleteSlot: vi.fn(),
        deleteSlotAsync: vi.fn().mockResolvedValue(undefined),
        isDeleting: false,
      } as unknown as ReturnType<typeof useAdminSlotsModule.useAdminSlots>)

      const newSlot: Slot = {
        ...mockSlot,
        id: 'new',
        currentBookings: 0,
      }

      render(
        <SlotEditDialog
          slot={newSlot}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      const submitButton = screen.getByRole('button', { name: 'Créer' })
      expect(submitButton).toBeInTheDocument()
    })

    it('création : un début passé bloque « Créer » avec son motif relié', () => {
      render(
        <SlotEditDialog slot={{ ...mockSlot, id: 'new', currentBookings: 0 }} open onOpenChange={vi.fn()} />,
        { wrapper }
      )
      const submit = screen.getByRole('button', { name: 'Créer' })
      expect(submit).toBeDisabled()
      expect(submit).toHaveAttribute('aria-describedby', expect.stringContaining('edit-start-past'))
      expect(screen.getByText(/Le début est déjà passé/)).toBeInTheDocument()
      // Le champ lui-même porte l'erreur, et le motif est annoncé.
      expect(screen.getByLabelText('Date et heure de début')).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByRole('alert')).toHaveTextContent(/Le début est déjà passé/)
    })

    it('création : le sélecteur de date refuse les jours passés ; en modification ils restent choisissables', async () => {
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      const pastIso = new Date(Date.now() - 2 * 86_400_000).toISOString()
      const pastDay = orgDayOf(pastIso)
      const base = { ...mockSlot, startTime: pastIso, endTime: new Date(Date.now() - 86_400_000).toISOString(), currentBookings: 0 }
      const dayButton = () => screen.queryByRole('grid') && (within(screen.getByRole('grid')).getByText(String(Number(pastDay.slice(8)))).closest('button') as HTMLButtonElement)

      const { unmount } = render(<SlotEditDialog slot={{ ...base, id: 'new' }} open onOpenChange={vi.fn()} />, { wrapper })
      await user.click(screen.getByLabelText(/Date et heure de début/))
      await waitFor(() => expect(dayButton()).toBeTruthy())
      expect(dayButton()).toBeDisabled()
      unmount()

      render(<SlotEditDialog slot={base} open onOpenChange={vi.fn()} />, { wrapper })
      await user.click(screen.getByLabelText(/Date et heure de début/))
      await waitFor(() => expect(dayButton()).toBeTruthy())
      expect(dayButton()).toBeEnabled()
    })

    it('devrait avoir un bouton "Créer" en mode création', () => {
      const newSlot: Slot = {
        ...mockSlot,
        id: 'new',
        currentBookings: 0,
      }

      render(
        <SlotEditDialog
          slot={newSlot}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      expect(screen.getByRole('button', { name: 'Créer' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Enregistrer' })).not.toBeInTheDocument()
    })

    it('devrait avoir un bouton "Enregistrer" en mode édition', () => {
      render(
        <SlotEditDialog
          slot={mockSlot}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Créer' })).not.toBeInTheDocument()
    })

    it('ne devrait pas afficher le message de réservations existantes en mode création', () => {
      const newSlot: Slot = {
        ...mockSlot,
        id: 'new',
        currentBookings: 0,
      }

      render(
        <SlotEditDialog
          slot={newSlot}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      expect(
        screen.queryByText(/réservation\(s\) existante\(s\)/)
      ).not.toBeInTheDocument()
    })


    it('devrait avoir la description appropriée en mode édition', () => {
      render(
        <SlotEditDialog
          slot={mockSlot}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      expect(
        screen.getByText(/appliquées immédiatement/i)
      ).toBeInTheDocument()
    })

    it('ne devrait pas valider la capacité min en mode création', () => {
      // En mode création, pas de validation capacity >= currentBookings
      // car il n'y a pas de réservations existantes
      const newSlot: Slot = {
        ...mockSlot,
        id: 'new',
        currentBookings: 0,
      }

      render(
        <SlotEditDialog
          slot={newSlot}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      const capacityInput = screen.getByLabelText(/Capacité/)

      // Capacité à 1 est valide en mode création
      expect(capacityInput).toHaveValue(5) // Valeur du slot mock
    })
  })

  describe('Warning capacité > nb invités', () => {
    it('affiche le warning quand capacity > nb invités et invités > 0', () => {
      vi.mocked(useInvitationStatusModule.useInvitationStatus).mockReturnValue({
        users: Array(3).fill(null),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      } as unknown as ReturnType<typeof useInvitationStatusModule.useInvitationStatus>)

      const slotWith5: Slot = { ...mockSlot, capacity: 5 }
      render(<SlotEditDialog slot={slotWith5} open onOpenChange={vi.fn()} />, { wrapper })

      expect(screen.getByText(/La capacité dépasse le nombre d'invités \(3\)/)).toBeInTheDocument()
    })

    it("n'affiche pas le warning quand capacity <= nb invités", () => {
      vi.mocked(useInvitationStatusModule.useInvitationStatus).mockReturnValue({
        users: Array(10).fill(null),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      } as unknown as ReturnType<typeof useInvitationStatusModule.useInvitationStatus>)

      const slotWith5: Slot = { ...mockSlot, capacity: 5 }
      render(<SlotEditDialog slot={slotWith5} open onOpenChange={vi.fn()} />, { wrapper })

      expect(screen.queryByText(/La capacité dépasse le nombre d'invités/)).not.toBeInTheDocument()
    })

    it('affiche le warning "aucun invité" quand la liste est vide', () => {
      // Par défaut beforeEach: users = [] — warning "aucun invité" affiché
      const slotWith500: Slot = { ...mockSlot, capacity: 500 }
      render(<SlotEditDialog slot={slotWith500} open onOpenChange={vi.fn()} />, { wrapper })

      expect(screen.getByText(/Aucun invité sélectionné pour cet événement/)).toBeInTheDocument()
      expect(screen.queryByText(/La capacité dépasse le nombre d'invités/)).not.toBeInTheDocument()
    })
  })

  describe('Phase 8.1: Slot Deletion Unification', () => {
    it('devrait avoir le bouton Supprimer actif même si des réservations existent (F9/AC9)', () => {
      const slotWithBookings: Slot = {
        ...mockSlot,
        currentBookings: 3,
      }

      render(
        <SlotEditDialog
          slot={slotWithBookings}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      // F9 : « Supprimer » = annulation (soft-delete) — déclenchable même avec
      // des réservations, c'est le cas cible de la fonctionnalité.
      const deleteButton = screen.getByRole('button', { name: /Supprimer/i })
      expect(deleteButton).not.toBeDisabled()
    })

    it('devrait avoir le bouton Supprimer actif si aucune réservation', () => {
      const slotWithoutBookings: Slot = {
        ...mockSlot,
        currentBookings: 0,
      }

      render(
        <SlotEditDialog
          slot={slotWithoutBookings}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      const deleteButton = screen.getByRole('button', { name: /Supprimer/i })
      expect(deleteButton).not.toBeDisabled()
    })

    it('ne devrait plus afficher de message « suppression désactivée » avec des réservations (F9)', () => {
      const slotWithBookings: Slot = {
        ...mockSlot,
        currentBookings: 2,
      }

      render(
        <SlotEditDialog
          slot={slotWithBookings}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      // F9 : le blocage sur réservations est levé, le message n'a plus lieu d'être.
      expect(screen.queryByText(/suppression désactivée/i)).not.toBeInTheDocument()
    })

    it("ne devrait pas afficher de message explicatif quand le bouton est actif", () => {
      const slotWithoutBookings: Slot = {
        ...mockSlot,
        currentBookings: 0,
      }

      render(
        <SlotEditDialog
          slot={slotWithoutBookings}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      expect(screen.queryByText(/suppression désactivée/i)).not.toBeInTheDocument()
    })

    it('ne devrait pas afficher le bouton Supprimer en mode création', () => {
      const newSlot: Slot = {
        ...mockSlot,
        id: 'new',
        currentBookings: 0,
      }

      render(
        <SlotEditDialog
          slot={newSlot}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      expect(screen.queryByRole('button', { name: /Supprimer/i })).not.toBeInTheDocument()
    })

    it('devrait ouvrir SlotDeleteDialog lors du clic sur Supprimer', async () => {
      const slotWithoutBookings: Slot = {
        ...mockSlot,
        currentBookings: 0,
      }

      render(
        <SlotEditDialog
          slot={slotWithoutBookings}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      const deleteButton = screen.getByRole('button', { name: /Supprimer/i })
      await userEvent.click(deleteButton)

      // SlotDeleteDialog should open - check for its title (cas 0 inscrit →
      // « Supprimer définitivement ce créneau ? », spec-conditional-slot-cancellation)
      // Use findBy to wait for the dialog to appear
      expect(await screen.findByText(/Supprimer définitivement ce créneau/i)).toBeInTheDocument()
    })

    it('ne devrait pas utiliser window.confirm', async () => {
      const originalConfirm = window.confirm
      window.confirm = vi.fn()

      const slotWithoutBookings: Slot = {
        ...mockSlot,
        currentBookings: 0,
      }

      render(
        <SlotEditDialog
          slot={slotWithoutBookings}
          open={true}
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      const deleteButton = screen.getByRole('button', { name: /Supprimer/i })
      await userEvent.click(deleteButton)

      // window.confirm should NOT have been called
      expect(window.confirm).not.toHaveBeenCalled()

      window.confirm = originalConfirm
    })

    it('le dialogue de suppression suit le créneau vivant, pas l’instantané pris à l’ouverture', async () => {
      const deleteSlotAsync = vi.fn().mockResolvedValue(undefined)
      vi.mocked(useAdminSlotsModule.useAdminSlots).mockReturnValue({
        updateSlot: updateSlotMock,
        isUpdating: false,
        // Deux inscrits arrivés pendant que le panneau était ouvert.
        slots: [{ ...mockSlot, currentBookings: 2 }],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
        createSlot: vi.fn(),
        isCreating: false,
        deleteSlot: vi.fn(),
        deleteSlotAsync,
        isDeleting: false,
      } as unknown as ReturnType<typeof useAdminSlotsModule.useAdminSlots>)

      render(<SlotEditDialog slot={{ ...mockSlot, currentBookings: 0 }} open onOpenChange={vi.fn()} />, { wrapper })

      await userEvent.click(screen.getByRole('button', { name: /Supprimer/i }))
      const dialog = await screen.findByRole('alertdialog')
      expect(within(dialog).getByText('Annuler ce créneau ?')).toBeInTheDocument()
      const confirm = within(dialog).getByRole('button', { name: 'Annuler le créneau' })
      await waitFor(() => expect(confirm).toBeEnabled())
      await userEvent.click(confirm)

      expect(deleteSlotAsync).toHaveBeenCalledWith('slot-123', undefined, true)
    })
  })

  describe('Créneau annulé (lecture seule)', () => {
    const cancelledSlot: Slot = {
      ...mockSlot,
      cancelledAt: '2026-03-10T12:00:00Z',
      cancellationReason: 'Salle indisponible',
    }

    it('affiche le badge « Annulé », le motif et désactive les champs', () => {
      render(
        <SlotEditDialog slot={cancelledSlot} open={true} onOpenChange={vi.fn()} />,
        { wrapper }
      )

      expect(screen.getByText('Annulé')).toBeInTheDocument()
      expect(screen.getByText(/Salle indisponible/)).toBeInTheDocument()
      // Tous les champs doivent être en lecture seule, pas seulement la capacité
      expect(screen.getByLabelText(/Date et heure de début/i)).toBeDisabled()
      expect(screen.getByLabelText(/Date et heure de fin/i)).toBeDisabled()
      expect(screen.getByLabelText(/Capacité/i)).toBeDisabled()
      expect(screen.getByLabelText(/Description/i)).toBeDisabled()
    })

    it('ne propose ni Enregistrer ni Supprimer pour un créneau annulé, seulement Fermer', () => {
      render(
        <SlotEditDialog slot={cancelledSlot} open={true} onOpenChange={vi.fn()} />,
        { wrapper }
      )

      expect(screen.queryByRole('button', { name: /Enregistrer/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Supprimer/i })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Fermer/i })).toBeInTheDocument()
    })
  })

  describe('Story 1.1 — créneaux multi-jours', () => {
    it('création multi-jours : envoie startTime/endTime sur des jours différents', async () => {
      const createSlotAsyncMock = vi.fn().mockResolvedValue(undefined)
      vi.mocked(useAdminSlotsModule.useAdminSlots).mockReturnValue({
        updateSlot: updateSlotMock,
        isUpdating: false,
        createSlotAsync: createSlotAsyncMock,
        isCreating: false,
        slots: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
        createSlot: vi.fn(),
        deleteSlot: vi.fn(),
        deleteSlotAsync: vi.fn().mockResolvedValue(undefined),
        isDeleting: false,
      } as unknown as ReturnType<typeof useAdminSlotsModule.useAdminSlots>)

      const newSlot: Slot = {
        ...mockSlot,
        id: 'new',
        startTime: '2099-03-15T09:00:00Z',
        endTime: '2099-03-15T11:00:00Z',
        currentBookings: 0,
      }

      render(<SlotEditDialog slot={newSlot} open={true} onOpenChange={vi.fn()} />, { wrapper })

      // Allonger la date de fin → multi-jours (ouvrir le DatePicker, choisir le 17 mars).
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      await user.click(screen.getByLabelText(/Date et heure de fin/))
      await user.click(within(screen.getByRole('grid')).getByText('17'))
      await user.keyboard('{Escape}')
      await user.click(screen.getByRole('button', { name: 'Créer' }))

      expect(createSlotAsyncMock).toHaveBeenCalledTimes(1)
      const payload = createSlotAsyncMock.mock.calls[0][0] as { startTime: string; endTime: string }
      expect(Date.parse(payload.endTime)).toBeGreaterThan(Date.parse(payload.startTime))
      // Jours de l'organisation distincts : 15 et 17 mars à Paris.
      expect(orgDayOf(payload.startTime)).toBe('2099-03-15')
      expect(orgDayOf(payload.endTime)).toBe('2099-03-17')
    })

    it('bloque l\'enregistrement et marque le champ de fin en erreur si fin < début', async () => {
      render(<SlotEditDialog slot={mockSlot} open={true} onOpenChange={vi.fn()} />, { wrapper })

      const endDateInput = screen.getByLabelText(/Date et heure de fin/)
      // Ouvrir le popover de l'heure de fin et choisir 08h (avant le début) → plage incohérente.
      // (Reculer la date de fin sous la date de début est impossible : minDate désactive ces jours.)
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      await user.click(endDateInput)
      await user.click(
        within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '08' })
      )
      await user.keyboard('{Escape}')

      const submitButton = screen.getByRole('button', { name: 'Enregistrer' })
      expect(submitButton).toBeDisabled()
      expect(endDateInput).toHaveAttribute('aria-invalid', 'true')
      // a11y (review #3) : le message est relié au champ et exposé comme alerte,
      // avant la mention FR86 (organisation à Paris, process à New York).
      expect(endDateInput).toHaveAttribute('aria-describedby', 'edit-end-error edit-hours-note')
      expect(screen.getByRole('alert')).toHaveTextContent(/après le début/)
      expect(
        screen.getByText(/La date\/heure de fin doit être après le début/)
      ).toBeInTheDocument()
      expect(updateSlotMock).not.toHaveBeenCalled()
    })

    it('affiche le badge « Multi-jours · N jours » et le récap de plage quand fin > début', async () => {
      render(<SlotEditDialog slot={mockSlot} open={true} onOpenChange={vi.fn()} />, { wrapper })

      const user = userEvent.setup({ pointerEventsCheck: 0 })
      await user.click(screen.getByLabelText(/Date et heure de fin/))
      await user.click(within(screen.getByRole('grid')).getByText('17'))
      await user.keyboard('{Escape}')

      // 15 → 17 mars = 3 jours calendaires inclusifs.
      expect(screen.getByText(/Multi-jours.*3 jours/)).toBeInTheDocument()
      expect(screen.getByText(/du .*15 mars.*au .*17 mars/)).toBeInTheDocument()
    })

    it('édition d\'un créneau multi-jours : recharge la vraie date de fin (AC5)', () => {
      const multiDaySlot: Slot = {
        ...mockSlot,
        startTime: '2026-03-15T09:00:00Z',
        endTime: '2026-03-17T17:00:00Z',
      }

      render(<SlotEditDialog slot={multiDaySlot} open={true} onOpenChange={vi.fn()} />, { wrapper })

      // Avant le fix, seule la date de début était conservée (date de fin perdue).
      expect(screen.getByLabelText(/Date et heure de début/)).toHaveTextContent('15 mars 2026')
      expect(screen.getByLabelText(/Date et heure de fin/)).toHaveTextContent('17 mars 2026')
    })

    it('mono-jour : aucun badge multi-jours ni récap (non-régression FR12)', () => {
      render(<SlotEditDialog slot={mockSlot} open={true} onOpenChange={vi.fn()} />, { wrapper })

      // mockSlot est mono-jour (15 mars) : pas de badge ni de récap de plage.
      expect(screen.queryByText(/Multi-jours/)).not.toBeInTheDocument()
      expect(screen.queryByText(/^du .* au /)).not.toBeInTheDocument()
    })

    it('durée > 7 jours : avertissement non bloquant, enregistrement toujours possible (AC4)', async () => {
      render(<SlotEditDialog slot={mockSlot} open={true} onOpenChange={vi.fn()} />, { wrapper })

      // 15 → 29 mars = 15 jours (> 7) : warning affiché. Le 29 est un jour non
      // ambigu de mars (le 25, lui, collisionne avec le 25 février hors-mois).
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      await user.click(screen.getByLabelText(/Date et heure de fin/))
      await user.click(within(screen.getByRole('grid')).getByText('29'))
      await user.keyboard('{Escape}')

      expect(screen.getByText(/Vérifiez la plage avant d'enregistrer/)).toBeInTheDocument()
      // L'avertissement ne bloque pas : la plage reste valide → bouton actif.
      expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled()
    })

    it('seuil >7j : exactement 7 jours inclusifs (15→21 mars) → badge mais pas de warning', async () => {
      render(<SlotEditDialog slot={mockSlot} open={true} onOpenChange={vi.fn()} />, { wrapper })

      // 15 → 21 mars = 7 jours calendaires inclusifs : frontière basse, pile au seuil.
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      await user.click(screen.getByLabelText(/Date et heure de fin/))
      await user.click(within(screen.getByRole('grid')).getByText('21'))
      await user.keyboard('{Escape}')

      expect(screen.getByText(/Multi-jours.*7 jours/)).toBeInTheDocument()
      // showLongWarning = spannedDays > 7 → 7 ne déclenche PAS le warning.
      expect(screen.queryByText(/Vérifiez la plage avant d'enregistrer/)).not.toBeInTheDocument()
    })

    it('seuil >7j : 8 jours inclusifs (15→22 mars) → warning + comptage exact', async () => {
      render(<SlotEditDialog slot={mockSlot} open={true} onOpenChange={vi.fn()} />, { wrapper })

      // 15 → 22 mars = 8 jours inclusifs : premier cas > 7. Le comptage exact
      // « 8 jours » verrouille toute régression du `+ 1` ou du `>` (vs `>=`).
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      await user.click(screen.getByLabelText(/Date et heure de fin/))
      await user.click(within(screen.getByRole('grid')).getByText('22'))
      await user.keyboard('{Escape}')

      expect(screen.getByText(/Ce créneau dure 8 jours/)).toBeInTheDocument()
    })

    // AD-7 (story 28.5) : une fin à 00h00 pile (Paris) n'occupe pas le lendemain.
    it('20h → 00h (Paris) : aucun badge multi-jours', () => {
      const evening: Slot = { ...mockSlot, startTime: '2026-03-15T19:00:00Z', endTime: '2026-03-15T23:00:00Z' }
      render(<SlotEditDialog slot={evening} open={true} onOpenChange={vi.fn()} />, { wrapper })
      expect(screen.queryByText(/Multi-jours/)).not.toBeInTheDocument()
    })

    it('15 mars 20h → 22 mars 00h (Paris) : 7 jours occupés, pas d’avertissement', () => {
      const week: Slot = { ...mockSlot, startTime: '2026-03-15T19:00:00Z', endTime: '2026-03-21T23:00:00Z' }
      render(<SlotEditDialog slot={week} open={true} onOpenChange={vi.fn()} />, { wrapper })
      expect(screen.getByText(/Multi-jours.*7 jours/)).toBeInTheDocument()
      expect(screen.queryByText(/Vérifiez la plage avant d'enregistrer/)).not.toBeInTheDocument()
    })
  })

  describe('Switch de notification', () => {
    it('mode édition, currentBookings=0 → Switch absent', () => {
      render(
        <SlotEditDialog
          slot={{ ...mockSlot, currentBookings: 0 }}
          open
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )
      expect(
        screen.queryByRole('switch', { name: /Notifier/i })
      ).not.toBeInTheDocument()
    })

    it('mode édition, currentBookings=3 → Switch présent et coché par défaut', () => {
      render(
        <SlotEditDialog
          slot={{ ...mockSlot, currentBookings: 3 }}
          open
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )
      const sw = screen.getByRole('switch', { name: /Notifier les 3 inscrits/i })
      expect(sw).toBeInTheDocument()
      expect(sw).toHaveAttribute('aria-checked', 'true')
    })

    it('accorde le libellé : 1 inscrit / 2 inscrits', () => {
      const { unmount } = render(
        <SlotEditDialog slot={{ ...mockSlot, currentBookings: 1 }} open onOpenChange={vi.fn()} />,
        { wrapper }
      )
      expect(screen.getByRole('switch', { name: "Notifier l'inscrit" })).toBeInTheDocument()
      unmount()
      render(
        <SlotEditDialog slot={{ ...mockSlot, currentBookings: 2 }} open onOpenChange={vi.fn()} />,
        { wrapper }
      )
      expect(screen.getByRole('switch', { name: 'Notifier les 2 inscrits' })).toBeInTheDocument()
    })

    it('mode création (id="new") → Switch absent', () => {
      render(
        <SlotEditDialog
          slot={{ ...mockSlot, id: 'new', currentBookings: 0 }}
          open
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )
      expect(
        screen.queryByRole('switch', { name: /Notifier/i })
      ).not.toBeInTheDocument()
    })

    it('notifyBookings propagé au payload — true par défaut, false après toggle', async () => {
      render(
        <SlotEditDialog
          slot={{ ...mockSlot, currentBookings: 3 }}
          open
          onOpenChange={vi.fn()}
        />,
        { wrapper }
      )

      // Rendre le formulaire dirty via la description
      fireEvent.change(screen.getByLabelText(/Description/i), {
        target: { value: 'Nouvelle desc' },
      })

      const saveButton = screen.getByRole('button', { name: 'Enregistrer' })
      await userEvent.click(saveButton)

      expect(updateSlotMock).toHaveBeenCalledWith(
        'slot-123',
        expect.objectContaining({ notifyBookings: true })
      )

      // Toggle le Switch → notifyBookings doit être false au prochain submit
      updateSlotMock.mockClear()
      const sw = screen.getByRole('switch', { name: /Notifier les 3 inscrits/i })
      fireEvent.click(sw)

      await userEvent.click(saveButton)

      expect(updateSlotMock).toHaveBeenCalledWith(
        'slot-123',
        expect.objectContaining({ notifyBookings: false })
      )
    })
  })

  // AD-6 (story 28.6) : jour + heure saisis dans le fuseau de l'organisation,
  // convertis par la seule `orgInstantOf`. Process en America/New_York.
  describe('Saisie dans le fuseau de l’organisation (AD-6)', () => {
    async function pickStartHour(hour: string) {
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      await user.click(screen.getByLabelText(/Date et heure de début/))
      await user.click(
        within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: hour })
      )
      await user.keyboard('{Escape}')
      return user
    }

    it('saisie de 14h sous un navigateur à six heures d’écart : instant de 14h à l’organisation', async () => {
      // 1er février : Paris UTC+1, New York UTC−5. 10h00 → 12h00 à Paris.
      const slot: Slot = { ...mockSlot, startTime: '2026-02-01T09:00:00Z', endTime: '2026-02-01T11:00:00Z' }
      render(<SlotEditDialog slot={slot} open onOpenChange={vi.fn()} />, { wrapper })

      const user = await pickStartHour('14')
      await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

      // 14h00 à Paris = 13h00Z (14h00 à New York serait 19h00Z). Fin recalée à 16h00, durée conservée.
      expect(updateSlotMock).toHaveBeenCalledWith(
        'slot-123',
        expect.objectContaining({ startTime: '2026-02-01T13:00:00.000Z', endTime: '2026-02-01T15:00:00.000Z' })
      )
    })

    it('heure inexistante (Paris, 29/03/2026 02h30) : message sous le champ, rien n’est envoyé', async () => {
      // 10h30 → 11h30 à Paris (UTC+2 ce jour-là après 02h00).
      const slot: Slot = { ...mockSlot, startTime: '2026-03-29T08:30:00Z', endTime: '2026-03-29T09:30:00Z' }
      render(<SlotEditDialog slot={slot} open onOpenChange={vi.fn()} />, { wrapper })

      await pickStartHour('02')

      const startField = screen.getByLabelText(/Date et heure de début/)
      expect(startField).toHaveTextContent('29 mars 2026 à 02:30')
      expect(startField).toHaveAttribute('aria-invalid', 'true')
      expect(startField).toHaveAttribute('aria-describedby', 'edit-start-error edit-hours-note')
      expect(screen.getByRole('alert')).toHaveTextContent("02:30 n'existe pas le 29/03/2026 (changement d'heure)")
      // Aucun badge ni recalage deviné sur une heure qui n'existe pas.
      expect(screen.queryByText(/Fin ajustée automatiquement/)).not.toBeInTheDocument()

      const submit = screen.getByRole('button', { name: 'Enregistrer' })
      expect(submit).toBeDisabled()
      expect(submit).toHaveAttribute('aria-describedby', 'edit-start-error')
      // Même une soumission forcée (Entrée dans le formulaire) n'envoie rien.
      fireEvent.submit(document.getElementById('slot-form')!)
      expect(updateSlotMock).not.toHaveBeenCalled()
    })

    it.each([
      // 09h30 → 10h30 à Paris (UTC+1 après le retour à l'heure d'hiver).
      ['Europe/Paris', '2026-10-25T08:30:00Z', '2026-10-25T09:30:00Z', '2026-10-25T00:30:00.000Z'],
      // 09h30 → 10h30 à Sydney (UTC+10 après le retour à l'heure normale).
      ['Australia/Sydney', '2026-04-04T23:30:00Z', '2026-04-05T00:30:00Z', '2026-04-04T15:30:00.000Z'],
    ])('heure double (%s, 02h30) : l’instant le plus tôt est enregistré', async (zone, start, end, earliest) => {
      setOrgTimezone(zone)
      try {
        render(<SlotEditDialog slot={{ ...mockSlot, startTime: start, endTime: end }} open onOpenChange={vi.fn()} />, { wrapper })

        const user = await pickStartHour('02')
        await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

        // La fin, non touchée, repart telle quelle.
        expect(updateSlotMock).toHaveBeenCalledWith(
          'slot-123',
          expect.objectContaining({ startTime: earliest, endTime: end })
        )
      } finally {
        setOrgTimezone('Europe/Paris')
      }
    })

    it('formulaire rouvert, seule la description modifiée : instants d’origine renvoyés tels quels', async () => {
      // Début = SECONDE occurrence de 02h30 le 25/10/2026 (UTC+1) : reconvertie,
      // elle deviendrait la première (00h30Z). Fin sous une autre graphie (+01:00).
      const slot: Slot = { ...mockSlot, startTime: '2026-10-25T01:30:00Z', endTime: '2026-10-25T03:00:00+01:00' }
      const { rerender } = render(<SlotEditDialog slot={slot} open onOpenChange={vi.fn()} />, { wrapper })
      rerender(<SlotEditDialog slot={slot} open={false} onOpenChange={vi.fn()} />)
      rerender(<SlotEditDialog slot={slot} open onOpenChange={vi.fn()} />)

      fireEvent.change(screen.getByLabelText(/Description/i), { target: { value: 'Nouvelle description' } })
      await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))

      expect(updateSlotMock).toHaveBeenCalledWith(
        'slot-123',
        expect.objectContaining({
          startTime: '2026-10-25T01:30:00Z',
          endTime: '2026-10-25T03:00:00+01:00',
          description: 'Nouvelle description',
        })
      )
    })

    it('pas de recalage « durée conservée » vers la seconde occurrence d’une heure double', async () => {
      // 01h30 → 02h30 (UTC+2) le 25/10/2026, durée 1 h. Début avancé à 02h30
      // (première occurrence, 00h30Z) : fin recalée = 01h30Z = 02h30 UTC+1, que la
      // saisie relirait comme 00h30Z. Aucun recalage ; l'erreur de plage reste.
      const slot: Slot = { ...mockSlot, startTime: '2026-10-24T23:30:00Z', endTime: '2026-10-25T00:30:00Z' }
      render(<SlotEditDialog slot={slot} open onOpenChange={vi.fn()} />, { wrapper })

      await pickStartHour('02')

      expect(screen.queryByText(/Fin ajustée automatiquement/)).not.toBeInTheDocument()
      expect(screen.getByText(/La date\/heure de fin doit être après le début/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
    })

    it('début désélectionné puis re-choisi : la fin synchronisée suit le nouveau jour', async () => {
      render(<SlotEditDialog slot={mockSlot} open onOpenChange={vi.fn()} />, { wrapper })
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      await user.click(screen.getByLabelText(/Date et heure de début/))
      // Clic sur le jour déjà choisi : désélection (début vidé), puis nouveau jour.
      await user.click(within(screen.getByRole('grid')).getByText('15'))
      await user.click(within(screen.getByRole('grid')).getByText('20'))
      await user.keyboard('{Escape}')

      expect(screen.getByLabelText(/Date et heure de fin/)).toHaveTextContent('20 mars 2026 à 12:00')
    })
  })

  describe('mention « Heures de … » (FR86)', () => {
    it('dans l’en-tête du panneau, rattachée aux deux champs, quand le navigateur a un autre décalage', () => {
      render(<SlotEditDialog slot={mockSlot} open onOpenChange={vi.fn()} />, { wrapper })
      // En-tête du panneau, à côté du titre, hors du nom accessible du dialog.
      const note = screen.getByText('Heures de Paris')
      // Le lecteur d'écran entend aussi pourquoi (complément sr-only).
      expect(note).toHaveTextContent("Heures de Paris, fuseau de l'association")
      expect(note).toHaveAttribute('id', 'edit-hours-note')
      expect(screen.getByRole('heading', { name: 'Modifier le créneau' }).parentElement).toContainElement(note)
      expect(screen.getByRole('dialog', { name: 'Modifier le créneau' })).toBeInTheDocument()
      expect(screen.getByLabelText(/Date et heure de début/)).toHaveAttribute('aria-describedby', 'edit-hours-note')
      expect(screen.getByLabelText(/Date et heure de fin/)).toHaveAttribute('aria-describedby', 'edit-hours-note')
    })

    it('absente, et non référencée, quand les décalages coïncident (Toronto, process à New York)', () => {
      setOrgTimezone('America/Toronto')
      try {
        render(<SlotEditDialog slot={mockSlot} open onOpenChange={vi.fn()} />, { wrapper })
        expect(screen.queryByText(/^Heures de/)).not.toBeInTheDocument()
        expect(screen.getByLabelText(/Date et heure de début/)).not.toHaveAttribute('aria-describedby')
        expect(screen.getByLabelText(/Date et heure de fin/)).not.toHaveAttribute('aria-describedby')
      } finally {
        setOrgTimezone('Europe/Paris')
      }
    })
  })
})

describe('SlotEditDialog — type d’heures (FR90, FR91)', () => {
  const updateSlot = vi.fn()
  const createSlotAsync = vi.fn().mockResolvedValue(undefined)
  // Créneau terminé, réservé, qui suit l'événement (« Heures »).
  const endedSlot: Slot = { ...mockSlot, hourTypeId: null }
  const IMPACT = { data: { data: { hourTypes: [{ id: 'ht-1', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }], realized: [{ hourTypeId: 'ht-1', total: { minutes: 0, hours: 0 } }], bookings: 0, entries: 0 } } }

  /** Réponse de `GET /admin/hours/reclassification` ; les autres lectures restent l'impact nul. */
  function reclassificationReturns(minutes: number | Error) {
    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (url !== '/admin/hours/reclassification') return IMPACT
      if (minutes instanceof Error) throw minutes
      return { data: { data: { minutes, hours: minutes / 60 } } }
    })
  }
  const reclassificationCalls = () =>
    vi.mocked(api.get).mock.calls.filter(([url]) => url === '/admin/hours/reclassification')

  beforeEach(() => {
    vi.clearAllMocks()
    reclassificationReturns(0)
    hourTypesMock.list = [
      { id: 'ht-default', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true },
      { id: 'ht-asso', name: 'Associatives', code: 'A', color: 'amber' as const, isDefault: false },
    ]
    vi.mocked(useAdminSlotsModule.useAdminSlots).mockReturnValue({
      updateSlot,
      isUpdating: false,
      slots: [],
      createSlotAsync,
      isCreating: false,
      deleteSlotAsync: vi.fn(),
      isDeleting: false,
    } as unknown as ReturnType<typeof useAdminSlotsModule.useAdminSlots>)
    vi.mocked(useInvitationStatusModule.useInvitationStatus).mockReturnValue({ users: [] } as never)
  })

  it('un seul type : aucun champ rendu', () => {
    hourTypesMock.list = [{ id: 'ht-default', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }]
    render(<SlotEditDialog slot={endedSlot} open onOpenChange={vi.fn()} />, { wrapper })
    expect(screen.queryByText("Type d'heures")).not.toBeInTheDocument()
  })

  it('« Comme l’événement (Heures) » en première option, sélectionnée par défaut', () => {
    render(<SlotEditDialog slot={endedSlot} open onOpenChange={vi.fn()} />, { wrapper })
    const radios = within(screen.getByRole('radiogroup', { name: "Type d'heures" })).getAllByRole('radio')
    expect(radios[0]).toHaveAccessibleName("Comme l'événement (Heures)")
    expect(radios[0]).toBeChecked()
  })

  it('création : le type choisi est envoyé ; laissé sur « comme l’événement », null', async () => {
    const newSlot: Slot = { ...mockSlot, id: 'new', currentBookings: 0, hourTypeId: null, startTime: '2099-03-15T09:00:00Z', endTime: '2099-03-15T11:00:00Z' }
    const user = userEvent.setup()
    const { unmount } = render(<SlotEditDialog slot={newSlot} open onOpenChange={vi.fn()} />, { wrapper })
    await user.click(screen.getByRole('radio', { name: 'Associatives' }))
    await user.click(screen.getByRole('button', { name: 'Créer' }))
    expect(createSlotAsync).toHaveBeenLastCalledWith(expect.objectContaining({ hourTypeId: 'ht-asso' }))
    unmount()

    render(<SlotEditDialog slot={newSlot} open onOpenChange={vi.fn()} />, { wrapper })
    await user.click(screen.getByRole('button', { name: 'Créer' }))
    expect(createSlotAsync).toHaveBeenLastCalledWith(expect.objectContaining({ hourTypeId: null }))
    expect(reclassificationCalls()).toHaveLength(0)
  })

  it('avec heures réalisées : une confirmation centrée s’ouvre, puis enregistre le type', async () => {
    reclassificationReturns(240)
    const user = userEvent.setup()
    render(<SlotEditDialog slot={endedSlot} open onOpenChange={vi.fn()} />, { wrapper })

    await user.click(screen.getByRole('radio', { name: 'Associatives' }))
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

    const confirm = await screen.findByRole('alertdialog')
    expect(within(confirm).getByText('Changer le type de ce créneau ?')).toBeInTheDocument()
    expect(screen.getByText("4h réalisées passeront du type Heures au type Associatives, dans tous les exercices.")).toBeInTheDocument()
    expect(screen.queryByText('Vos autres modifications seront enregistrées en même temps.')).not.toBeInTheDocument()
    expect(reclassificationCalls()).toEqual([['/admin/hours/reclassification', { params: { slotId: 'slot-123' } }]])
    expect(updateSlot).not.toHaveBeenCalled()

    await user.click(within(confirm).getByRole('button', { name: 'Changer le type' }))
    expect(updateSlot).toHaveBeenCalledWith('slot-123', expect.objectContaining({ hourTypeId: 'ht-asso' }))
  })

  it('Retour ferme la confirmation sans perdre la saisie ni quitter le Sheet', async () => {
    reclassificationReturns(240)
    const user = userEvent.setup()
    render(<SlotEditDialog slot={endedSlot} open onOpenChange={vi.fn()} />, { wrapper })

    fireEvent.change(screen.getByLabelText(/Capacité/), { target: { value: '6' } })
    await user.click(screen.getByRole('radio', { name: 'Associatives' }))
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    const confirm = await screen.findByRole('alertdialog')
    await user.click(within(confirm).getByRole('button', { name: 'Retour' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByText('Modifier le créneau')).toBeInTheDocument()
    expect(screen.getByLabelText(/Capacité/)).toHaveValue(6)
    expect(screen.getByRole('radio', { name: 'Associatives' })).toBeChecked()
    expect(updateSlot).not.toHaveBeenCalled()
  })

  it('type et capacité changés ensemble : la confirmation annonce les autres modifications', async () => {
    reclassificationReturns(240)
    const user = userEvent.setup()
    render(<SlotEditDialog slot={endedSlot} open onOpenChange={vi.fn()} />, { wrapper })

    fireEvent.change(screen.getByLabelText(/Capacité/), { target: { value: '6' } })
    await user.click(screen.getByRole('radio', { name: 'Associatives' }))
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

    const confirm = await screen.findByRole('alertdialog')
    expect(within(confirm).getByText('Vos autres modifications seront enregistrées en même temps.')).toBeInTheDocument()
  })

  it('sans heures réalisées : enregistrement direct', async () => {
    const user = userEvent.setup()
    render(<SlotEditDialog slot={endedSlot} open onOpenChange={vi.fn()} />, { wrapper })

    await user.click(screen.getByRole('radio', { name: 'Associatives' }))
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() =>
      expect(updateSlot).toHaveBeenCalledWith('slot-123', expect.objectContaining({ hourTypeId: 'ht-asso' })),
    )
    expect(screen.queryByText('Changer le type de ce créneau ?')).not.toBeInTheDocument()
  })

  it('vérification en échec : message, rien d’enregistré, formulaire de nouveau soumettable', async () => {
    reclassificationReturns(new Error('réseau'))
    const user = userEvent.setup()
    render(<SlotEditDialog slot={endedSlot} open onOpenChange={vi.fn()} />, { wrapper })

    await user.click(screen.getByRole('radio', { name: 'Associatives' }))
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalled())
    expect(updateSlot).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled()
  })

  it('type propre identique à celui de l’événement remis à « comme l’événement » : null envoyé, aucune vérification', async () => {
    const user = userEvent.setup()
    render(<SlotEditDialog slot={{ ...endedSlot, hourTypeId: 'ht-default' }} open onOpenChange={vi.fn()} />, { wrapper })

    await user.click(screen.getByRole('radio', { name: "Comme l'événement (Heures)" }))
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))

    expect(reclassificationCalls()).toHaveLength(0)
    expect(updateSlot).toHaveBeenCalledWith('slot-123', expect.objectContaining({ hourTypeId: null }))
  })
})
