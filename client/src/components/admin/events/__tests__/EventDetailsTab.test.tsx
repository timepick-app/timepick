import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventDetailsTab, type EventDetailsTabRef } from '../EventDetailsTab'
import { createRef } from 'react'
import type { Event, UseUpdateEventOptions } from '@/hooks/useEvents'
import { getEventPublicUrl } from '@/hooks/useEvents'
import { setOrgTimezone } from '@/lib/orgTime'
import { toast } from 'sonner'
// Toast is auto-mocked via global setup (vi.mock('sonner'))

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

// Mock du hook useUpdateEvent
const mockUpdateEvent = vi.fn()
const mockIsUpdating = false


vi.mock('@/hooks/useEvents', () => ({
  useUpdateEvent: (_options?: UseUpdateEventOptions) => {
    return {
      updateEvent: mockUpdateEvent,
      isUpdating: mockIsUpdating
    }
  },
  getEventPublicUrl: (eventId: string) => `${window.location.origin}/events/${eventId}`,
  type: {
    Event: {}
  }
}))

// Mock ToggleSwitch component
vi.mock('@/components/admin/ToggleSwitch', () => ({
  ToggleSwitch: ({ id, checked, onCheckedChange, disabled }: {
    id: string
    checked: boolean
    onCheckedChange: (checked: boolean) => void
    disabled?: boolean
  }) => (
    <input
      type="checkbox"
      id={id}
      checked={checked}
      onChange={(e) => onCheckedChange(e.target.checked)}
      disabled={disabled}
      data-testid={`toggle-${id}`}
    />
  )
}))

// Mock NavigationBlockerContext pour éviter l'erreur "must be used within NavigationBlockerProvider"
vi.mock('@/contexts/NavigationBlockerContext', () => ({
  useNavigationBlocker: () => ({
    blockNavigation: vi.fn(),
    unblockNavigation: vi.fn(),
    isBlocked: false,
    requestNavigation: vi.fn(() => true),
    confirmAndLeave: vi.fn(),
    cancelAndStay: vi.fn(),
    showConfirmDialog: false,
    pendingPath: null,
    triggerBlocker: vi.fn(),
  }),
}))

// Tiptap/ProseMirror est inutilisable sous jsdom — cf. @/test/mockRichTextEditor.
vi.mock('@/components/ui/rich-text-editor', () => import('@/test/mockRichTextEditor'))

// Types d'heures : un seul par défaut (aucun champ rendu) ; les tests du type en posent deux.
const hourTypesMock = vi.hoisted(() => ({
  list: [{ id: 'hour-type-default', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }] as import('@timepick/shared').HourType[],
  fetchReclassification: vi.fn(),
}))
vi.mock('@/hooks/useHourTypes', () => ({ useHourTypes: () => ({ data: hourTypesMock.list }) }))
vi.mock('@/hooks/useHours', () => ({ useFetchReclassification: () => hourTypesMock.fetchReclassification }))

describe('EventDetailsTab', () => {
  const mockEvent: Event = {
    id: '123',
    name: 'Événement Test',
    description: 'Description test',
    isPublished: false,
    opensAt: null,
    hasCustomInvitation: false,
    hourTypeId: 'hour-type-default',
    periodStart: null,
    periodEnd: null,
    createdAt: '2026-01-26T10:00:00Z',
    updatedAt: '2026-01-26T10:00:00Z'
  }

  // updatedAt renvoyé par une sauvegarde réussie. Le composant compare cette clé
  // à celle de l'event rechargé : les deux DOIVENT rester couplées.
  const SAVED_AT = '2026-01-26T12:00:00Z'

  const mockOnSaved = vi.fn()
  const mockOnDirtyChange = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    // Le vrai `updateEvent` résout avec l'Event mis à jour (useEvents: mutateAsync).
    // Le composant en dérive la clé serveur attendue — le mock doit tenir ce contrat.
    mockUpdateEvent.mockResolvedValue({ ...mockEvent, name: 'Nom sauvegardé', updatedAt: SAVED_AT })
  })

  it('devrait rendre le formulaire avec les valeurs pré-remplies', () => {
    render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    expect(screen.getByDisplayValue('Événement Test')).toBeInTheDocument()
    expect((screen.getByLabelText(/description/i) as HTMLTextAreaElement).value).toContain('Description test')
    // Note: Le champ État a été retiré de ce formulaire (Story 18.1)
    // Il est maintenant géré hors de ce formulaire (EventEditActions en édition / EventCreateBanner en création)
  })


  it('devrait afficher le nom normal pour les événements non-draft', () => {
    const normalEvent = {
      ...mockEvent,
      name: 'Fête de fin d\'année'
    }

    render(
      <EventDetailsTab
        event={normalEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    const nameInput = screen.getByLabelText(/nom de l'événement/i)
    expect(nameInput).toHaveValue('Fête de fin d\'année')
  })

  // NOTE: Tests pour l'avertissement "événement publié" supprimés (Story 18.6)
  // Le composant ne gère plus cet avertissement — déplacé vers EventEditActions (édition) / EventCreateBanner (création)

  it('devrait mettre à jour les valeurs du formulaire lors de la saisie', async () => {
    render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    const nameInput = screen.getByLabelText(/nom de l'événement/i)
    fireEvent.change(nameInput, { target: { value: 'Nouveau nom' } })

    expect(nameInput).toHaveValue('Nouveau nom')

    // Vérifier que le parent est notifié du changement dirty
    await waitFor(() => {
      expect(mockOnDirtyChange).toHaveBeenCalledWith(true)
    })
  })

  // NOTE: Tests pour les boutons Sauvegarder/Annuler supprimés (Story 18.6)
  // Les boutons sont maintenant gérés par EventFormPage via l'API imperative (ref)

  it('devrait afficher le compteur de caractères pour le nom', () => {
    render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    // Le compteur affiche la longueur actuelle du nom avec un maximum de 200
    expect(screen.getByText(/\/200 caractères/)).toBeInTheDocument()
  })

  it('devrait afficher le sélecteur de date d\'ouverture avec toggle activé', () => {
    // 00h00Z le 1er février = 01h00 à Paris (19h00 le 31 janvier à New York).
    const eventWithDate = {
      ...mockEvent,
      opensAt: '2026-02-01T00:00:00Z'
    }

    render(
      <EventDetailsTab
        event={eventWithDate}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    // Vérifier que le ToggleSwitch pour la planification est présent et activé
    expect(screen.getByTestId('toggle-isScheduled')).toBeChecked()
    // Vérifier que le trigger affiche la date opensAt dans le fuseau de l'organisation
    expect(screen.getByLabelText(/date d'ouverture des inscriptions/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/date d'ouverture des inscriptions/i)).toHaveTextContent('1 février 2026 à 01:00')
  })

  // Note: Le test "devrait afficher 'Publié' si l'événement est publié" a été retiré (Story 18.1)
  // Le champ État est maintenant géré hors de ce formulaire (EventEditActions en édition / EventCreateBanner en création)

  it('devrait être accessible : labels associés aux champs', () => {
    render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    expect(screen.getByLabelText(/nom de l'événement/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/description/i)).toBeInTheDocument()
    // Note: Le champ État a été retiré (Story 18.1) - géré hors de ce formulaire (EventEditActions en édition / EventCreateBanner en création)
  })

  it('devrait gérer la description vide', () => {
    const eventWithoutDescription = { ...mockEvent, description: null }

    render(
      <EventDetailsTab
        event={eventWithoutDescription}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    const descriptionInput = screen.getByLabelText(/description/i)
    expect(descriptionInput).toHaveValue('')
  })

  it('devrait afficher le sélecteur de date pour les événements avec une date d\'ouverture', () => {
    const eventWithDate = {
      ...mockEvent,
      opensAt: '2026-02-01T00:00:00Z'
    }

    render(
      <EventDetailsTab
        event={eventWithDate}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    // Vérifier que le ToggleSwitch est activé quand opensAt est défini
    expect(screen.getByTestId('toggle-isScheduled')).toBeChecked()
    // Vérifier que le trigger affiche la date opensAt dans le fuseau de l'organisation
    expect(screen.getByLabelText(/date d'ouverture des inscriptions/i)).toHaveTextContent('1 février 2026 à 01:00')
  })

  it('devrait afficher le sélecteur de date pour les événements sans date d\'ouverture', () => {
    render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    // Vérifier que le ToggleSwitch est désactivé quand opensAt est null
    expect(screen.getByTestId('toggle-isScheduled')).not.toBeChecked()
    // Vérifier que le trigger affiche le placeholder quand aucune date
    expect(screen.getByLabelText(/date d'ouverture des inscriptions/i)).toHaveTextContent('Choisir date et heure')
  })

  it('devrait afficher le compteur de caractères pour la description', () => {
    render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    // Le compteur affiche la longueur actuelle de la description avec un maximum de 5000
    expect(screen.getByText(/\/5000 caractères/)).toBeInTheDocument()
  })

  it('devrait resynchroniser le formulaire quand un nouvel event est fourni', () => {
    const { rerender } = render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    expect(screen.getByDisplayValue('Événement Test')).toBeInTheDocument()
    expect((screen.getByLabelText(/description/i) as HTMLTextAreaElement).value).toContain('Description test')

    // Nouvel objet event (updatedAt différent → eventKey change) : le formulaire doit
    // refléter les nouvelles valeurs sans interaction (resync pendant le rendu).
    const updatedEvent: Event = {
      ...mockEvent,
      name: 'Événement Modifié',
      description: 'Nouvelle description',
      updatedAt: '2026-01-26T11:00:00Z',
    }

    rerender(
      <EventDetailsTab
        event={updatedEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    expect(screen.getByDisplayValue('Événement Modifié')).toBeInTheDocument()
    expect((screen.getByLabelText(/description/i) as HTMLTextAreaElement).value).toContain('Nouvelle description')
  })

  it("ne réinitialise pas le formulaire quand l'event change côté serveur pendant une saisie", () => {
    const { rerender } = render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    fireEvent.change(screen.getByLabelText(/nom de l'événement/i), {
      target: { value: 'Saisie en cours' },
    })
    expect(screen.getByLabelText(/nom de l'événement/i)).toHaveValue('Saisie en cours')

    // Modification concurrente ramenée par un rafraîchissement d'arrière-plan
    // (retour d'onglet, invalidation de cache) : updatedAt change sans que l'utilisateur
    // ait sauvegardé. La saisie en cours doit survivre.
    rerender(
      <EventDetailsTab
        event={{ ...mockEvent, name: 'Modifié ailleurs', updatedAt: '2026-01-26T12:00:00Z' }}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    expect(screen.getByLabelText(/nom de l'événement/i)).toHaveValue('Saisie en cours')
  })

  it('adopte la version serveur après notre propre sauvegarde, formulaire modifié inclus', async () => {
    const ref = createRef<EventDetailsTabRef>()
    const { rerender } = render(
      <EventDetailsTab
        ref={ref}
        event={mockEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    fireEvent.change(screen.getByLabelText(/nom de l'événement/i), {
      target: { value: 'Nom sauvegardé' },
    })
    await act(async () => {
      await ref.current?.save()
    })
    expect(mockUpdateEvent).toHaveBeenCalled()

    // L'event rechargé après mutation porte un updatedAt neuf : ici la resync DOIT
    // avoir lieu, sinon originalData reste en arrière et le formulaire reste dirty.
    rerender(
      <EventDetailsTab
        ref={ref}
        event={{ ...mockEvent, name: 'Nom sauvegardé', updatedAt: SAVED_AT }}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    expect(screen.getByLabelText(/nom de l'événement/i)).toHaveValue('Nom sauvegardé')
    await waitFor(() => {
      expect(mockOnDirtyChange).toHaveBeenLastCalledWith(false)
    })
  })

  it("une sauvegarde échouée n'autorise pas l'adoption d'une version tierce", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockUpdateEvent.mockRejectedValueOnce(new Error('réseau'))
    const ref = createRef<EventDetailsTabRef>()
    const { rerender } = render(
      <EventDetailsTab
        ref={ref}
        event={mockEvent}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    fireEvent.change(screen.getByLabelText(/nom de l'événement/i), {
      target: { value: 'Saisie en cours' },
    })
    await act(async () => {
      expect(await ref.current?.save()).toBe(false)
    })

    // La sauvegarde a échoué : aucune clé serveur n'a été posée. Un `updatedAt`
    // arrivant ensuite ne peut venir que d'un tiers — il ne doit rien écraser.
    rerender(
      <EventDetailsTab
        ref={ref}
        event={{ ...mockEvent, name: 'Modifié ailleurs', updatedAt: '2026-01-26T13:00:00Z' }}
        onSaved={mockOnSaved}
        onDirtyChange={mockOnDirtyChange}
      />
    )

    expect(screen.getByLabelText(/nom de l'événement/i)).toHaveValue('Saisie en cours')
  })

  describe('date d’ouverture saisie dans le fuseau de l’organisation (AD-6)', () => {
    async function pickOpensAtHour(hour: string) {
      const user = userEvent.setup()
      await user.click(screen.getByTestId('opensAt-input'))
      await user.click(within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: hour }))
    }

    it('activer la date d’ouverture la pose à maintenant, jour et heure de l’organisation', async () => {
      // 03h30Z le 12 juin : 05h30 le 12 à Paris, 23h30 le 11 à New York (process).
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-06-12T03:30:00Z'))
      try {
        const ref = createRef<EventDetailsTabRef>()
        render(<EventDetailsTab ref={ref} event={mockEvent} />)
        fireEvent.click(screen.getByTestId('toggle-isScheduled'))

        expect(screen.getByTestId('opensAt-input')).toHaveTextContent('12 juin 2026 à 05:30')
        await act(async () => {
          expect(await ref.current?.save()).toBe(true)
        })
        expect(mockUpdateEvent).toHaveBeenCalledWith('123', expect.objectContaining({ opensAt: '2026-06-12T03:30:00.000Z' }))
      } finally {
        vi.useRealTimers()
      }
    })

    it('envoie l’heure choisie en instant de l’organisation (14h00 à Paris)', async () => {
      const ref = createRef<EventDetailsTabRef>()
      render(<EventDetailsTab ref={ref} event={{ ...mockEvent, opensAt: '2026-02-01T00:00:00Z' }} />)

      await pickOpensAtHour('14')
      await act(async () => {
        expect(await ref.current?.save()).toBe(true)
      })

      // 14h00 à Paris le 1er février = 13h00Z (14h00 à New York serait 19h00Z).
      expect(mockUpdateEvent).toHaveBeenCalledWith('123', expect.objectContaining({ opensAt: '2026-02-01T13:00:00.000Z' }))
    })

    it('refuse une heure inexistante (29/03/2026 02h30) : message sous le champ, rien n’est envoyé', async () => {
      const ref = createRef<EventDetailsTabRef>()
      // 08h30Z le 29 mars = 10h30 à Paris.
      render(<EventDetailsTab ref={ref} event={{ ...mockEvent, opensAt: '2026-03-29T08:30:00Z' }} />)

      await pickOpensAtHour('02')

      expect(screen.getByRole('alert')).toHaveTextContent("02:30 n'existe pas le 29/03/2026 (changement d'heure)")
      expect(screen.getByTestId('opensAt-input')).toHaveAttribute('aria-describedby', 'opensAt-error opensAt-hours-note')
      await act(async () => {
        expect(await ref.current?.save()).toBe(false)
      })
      expect(mockUpdateEvent).not.toHaveBeenCalled()
    })

    it('formulaire rouvert, seule la description modifiée : la date d’ouverture d’origine n’est pas reconvertie', async () => {
      // SECONDE occurrence de 02h30 le 25/10/2026 (UTC+1) : reconvertie, elle deviendrait la première (00h30Z).
      const event = { ...mockEvent, opensAt: '2026-10-25T01:30:00Z' }
      const ref = createRef<EventDetailsTabRef>()
      const { unmount } = render(<EventDetailsTab ref={ref} event={event} />)
      unmount()
      render(<EventDetailsTab ref={ref} event={event} />)

      fireEvent.change(screen.getByLabelText(/description/i), { target: { value: 'Nouvelle description' } })
      await act(async () => {
        expect(await ref.current?.save()).toBe(true)
      })

      const payload = mockUpdateEvent.mock.calls[0][1] as Record<string, unknown>
      expect(payload.description).toContain('Nouvelle description')
      // Champ non touché : rien n'est renvoyé, l'instant d'origine reste celui du serveur.
      expect(payload).not.toHaveProperty('opensAt')
    })
  })

  describe('mention « Heures de … » (FR86)', () => {
    it('à côté du libellé de la date d’ouverture, rattachée au champ', () => {
      render(<EventDetailsTab event={mockEvent} />)
      expect(screen.getByText('Heures de Paris')).toHaveAttribute('id', 'opensAt-hours-note')
      expect(screen.getByTestId('opensAt-input')).toHaveAttribute('aria-describedby', 'opensAt-hours-note')
    })

    it('absente quand les décalages coïncident (Toronto, process à New York)', () => {
      setOrgTimezone('America/Toronto')
      try {
        render(<EventDetailsTab event={mockEvent} />)
        expect(screen.queryByText(/^Heures de/)).not.toBeInTheDocument()
        expect(screen.getByTestId('opensAt-input')).not.toHaveAttribute('aria-describedby')
      } finally {
        setOrgTimezone('Europe/Paris')
      }
    })
  })
})

describe('Event Public URL', () => {
  const mockEvent: Event = {
    id: 'test-event-123',
    name: 'Événement Test',
    description: 'Description test',
    isPublished: false,
    opensAt: null,
    hasCustomInvitation: false,
    hourTypeId: 'hour-type-default',
    periodStart: null,
    periodEnd: null,
    createdAt: '2026-01-26T10:00:00Z',
    updatedAt: '2026-01-26T10:00:00Z'
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should generate correct public URL for event', () => {
    const eventId = 'test-event-123'
    const url = getEventPublicUrl(eventId)
    expect(url).toContain('/events/')
    expect(url).toContain(eventId)
  })

  it('should include current origin in public URL', () => {
    const eventId = 'test-event-456'
    const url = getEventPublicUrl(eventId)
    expect(url).toContain(window.location.origin)
  })

  it('should render URL field with copy button', async () => {
    render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={vi.fn()}
        onDirtyChange={vi.fn()}
      />
    )

    const urlInput = screen.getByRole('textbox', { name: /lien de l'événement/i })
    expect(urlInput).toBeInTheDocument()
    expect(urlInput).toHaveAttribute('readOnly')

    // Check for copy button
    const copyButton = screen.getByRole('button', { name: /copier le lien/i })
    expect(copyButton).toBeInTheDocument()
  })

  it('should render a button opening the public URL in a new tab', () => {
    render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={vi.fn()}
        onDirtyChange={vi.fn()}
      />
    )

    // asChild => <a> rendu en bouton : rôle « link ».
    const openLink = screen.getByRole('link', { name: /ouvrir le lien dans un nouvel onglet/i })
    expect(openLink).toHaveAttribute('href', getEventPublicUrl(mockEvent.id))
    expect(openLink).toHaveAttribute('target', '_blank')
    expect(openLink).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })

  it('should copy URL to clipboard when copy button is clicked', async () => {
    const user = userEvent.setup()
    const mockEvent = {
      id: 'test-copy-event',
      name: 'Test Event',
      description: null,
      isPublished: false,
      opensAt: null,
      hasCustomInvitation: false,
      hourTypeId: 'hour-type-default',
      periodStart: null,
      periodEnd: null,
      createdAt: '2026-01-26T10:00:00Z',
      updatedAt: '2026-01-26T10:00:00Z'
    }

    const writeTextSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()

    render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={vi.fn()}
        onDirtyChange={vi.fn()}
      />
    )

    const copyButton = screen.getByRole('button', { name: /copier le lien/i })
    await user.click(copyButton)

    expect(writeTextSpy).toHaveBeenCalled()
    expect(writeTextSpy.mock.calls[0][0]).toContain(mockEvent.id)

    // Check for "Lien copié !" text
    await waitFor(() => {
      expect(screen.getByText('Lien copié !')).toBeInTheDocument()
    })

    writeTextSpy.mockRestore()
  })

  it('should show Check icon after successful copy', async () => {
    const user = userEvent.setup()
    const writeTextSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()

    render(
      <EventDetailsTab
        event={mockEvent}
        onSaved={vi.fn()}
        onDirtyChange={vi.fn()}
      />
    )

    const copyButton = screen.getByRole('button', { name: /copier le lien/i })
    await user.click(copyButton)

    await waitFor(() => {
      const checkIcon = copyButton.querySelector('.text-green-600')
      expect(checkIcon).toBeInTheDocument()
    })

    writeTextSpy.mockRestore()
  })
})

describe('EventDetailsTab — type d’heures (FR90, FR91)', () => {
  const event: Event = {
    id: 'evt-1',
    name: 'Kermesse',
    description: null,
    isPublished: true,
    opensAt: null,
    hasCustomInvitation: false,
    hourTypeId: 'hour-type-default',
    createdAt: '2026-01-26T10:00:00Z',
    updatedAt: '2026-01-26T10:00:00Z',
  }
  const ONE_TYPE = [{ id: 'hour-type-default', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }]
  const TWO_TYPES = [...ONE_TYPE, { id: 'ht-asso', name: 'Associatives', code: 'A', color: 'amber' as const, isDefault: false }]

  beforeEach(() => {
    vi.clearAllMocks()
    hourTypesMock.list = TWO_TYPES
    mockUpdateEvent.mockResolvedValue({ ...event, hourTypeId: 'ht-asso', updatedAt: '2026-01-26T12:00:00Z' })
  })

  async function changeTypeAndSave() {
    const ref = createRef<EventDetailsTabRef>()
    render(<EventDetailsTab ref={ref} event={event} />)
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Associatives' }))
    let saved: boolean | undefined
    await act(async () => {
      saved = await ref.current?.save()
    })
    return saved
  }

  it('un seul type : aucun champ rendu', () => {
    hourTypesMock.list = ONE_TYPE
    render(<EventDetailsTab event={event} />)
    expect(screen.queryByText("Type d'heures")).not.toBeInTheDocument()
  })

  it('deux types : le type de l’événement est sélectionné', () => {
    render(<EventDetailsTab event={event} />)
    expect(screen.getByRole('radiogroup', { name: "Type d'heures" })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Heures' })).toBeChecked()
  })

  it('sans heures réalisées : enregistrement direct, sans confirmation', async () => {
    hourTypesMock.fetchReclassification.mockResolvedValue({ minutes: 0, hours: 0 })
    expect(await changeTypeAndSave()).toBe(true)
    expect(hourTypesMock.fetchReclassification).toHaveBeenCalledWith({ eventId: 'evt-1' })
    expect(mockUpdateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({ hourTypeId: 'ht-asso' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('avec heures réalisées : confirmation chiffrée, puis enregistrement', async () => {
    hourTypesMock.fetchReclassification.mockResolvedValue({ minutes: 1080, hours: 18 })
    expect(await changeTypeAndSave()).toBe(false)
    expect(mockUpdateEvent).not.toHaveBeenCalled()

    const dialog = screen.getByRole('alertdialog', { name: 'Changer le type de cet événement ?' })
    expect(dialog).toHaveTextContent("18h réalisées passeront du type Heures au type Associatives, dans tous les exercices.")
    await userEvent.setup().click(within(dialog).getByRole('button', { name: 'Changer le type' }))

    expect(mockUpdateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({ hourTypeId: 'ht-asso' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('type inchangé : ni vérification ni hourTypeId envoyé', async () => {
    const ref = createRef<EventDetailsTabRef>()
    render(<EventDetailsTab ref={ref} event={event} />)
    fireEvent.change(screen.getByLabelText(/nom de l'événement/i), { target: { value: 'Kermesse 2026' } })
    await act(async () => {
      await ref.current?.save()
    })
    expect(hourTypesMock.fetchReclassification).not.toHaveBeenCalled()
    expect(mockUpdateEvent.mock.calls[0][1]).not.toHaveProperty('hourTypeId')
  })

  it('changer seulement le type rend le formulaire modifié (bouton Enregistrer actif)', async () => {
    const onDirtyChange = vi.fn()
    render(<EventDetailsTab event={event} onDirtyChange={onDirtyChange} />)
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Associatives' }))
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true))
  })

  it('vérification en échec : message, rien d’enregistré ; un nouvel essai repart', async () => {
    hourTypesMock.fetchReclassification.mockRejectedValueOnce(new Error('réseau'))
    const ref = createRef<EventDetailsTabRef>()
    render(<EventDetailsTab ref={ref} event={event} />)
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Associatives' }))

    await act(async () => {
      expect(await ref.current!.save()).toBe(false)
    })
    expect(vi.mocked(toast.error)).toHaveBeenCalled()
    expect(mockUpdateEvent).not.toHaveBeenCalled()

    hourTypesMock.fetchReclassification.mockResolvedValue({ minutes: 0, hours: 0 })
    await act(async () => {
      expect(await ref.current!.save()).toBe(true)
    })
    expect(hourTypesMock.fetchReclassification).toHaveBeenCalledTimes(2)
    expect(mockUpdateEvent).toHaveBeenCalledTimes(1)
  })

  it('deux enregistrements pendant la vérification : une seule lecture, un seul envoi', async () => {
    const pending = Promise.withResolvers<{ minutes: number; hours: number }>()
    hourTypesMock.fetchReclassification.mockReturnValue(pending.promise)
    const ref = createRef<EventDetailsTabRef>()
    render(<EventDetailsTab ref={ref} event={event} />)
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Associatives' }))

    await act(async () => {
      const first = ref.current!.save()
      expect(await ref.current!.save()).toBe(false)
      pending.resolve({ minutes: 0, hours: 0 })
      expect(await first).toBe(true)
    })
    expect(hourTypesMock.fetchReclassification).toHaveBeenCalledTimes(1)
    expect(mockUpdateEvent).toHaveBeenCalledTimes(1)
  })
})
