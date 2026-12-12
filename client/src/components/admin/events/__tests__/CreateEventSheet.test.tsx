import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { toast } from 'sonner'
import type { ReactNode } from 'react'
import { CreateEventSheet } from '../CreateEventSheet'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

// --- Mocks ---

const mockNavigate = vi.fn()
const mockCreateEvent = vi.fn()

// react-router-dom : useNavigate mocké directement — pas de contexte Router requis
// (vi.importActual évité : le factory vi.mock est hissé avant les imports statiques)
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

vi.mock('@/hooks/useEvents', () => ({
  useCreateEvent: () => ({
    createEvent: mockCreateEvent,
    isCreating: false,
  }),
}))

// Sheet : portails Radix UI non supportés par jsdom — mock passthrough contrôlé par `open`
vi.mock('@/components/ui/sheet', () => ({
  Sheet: ({ open, children }: { open: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }) =>
    open ? <div data-testid="sheet">{children}</div> : null,
  SheetContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetHeader: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
  SheetFooter: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

// Tiptap/ProseMirror est inutilisable sous jsdom — cf. @/test/mockRichTextEditor.
vi.mock('@/components/ui/rich-text-editor', () => import('@/test/mockRichTextEditor'))

// useMediaQuery : jsdom ne fournit pas window.matchMedia → mock desktop par défaut
vi.mock('@/hooks/useMediaQuery', () => ({
  useMediaQuery: vi.fn(() => false),
}))

// Types d'heures : un seul par défaut (aucun champ rendu).
const hourTypesMock = vi.hoisted(() => ({
  list: [{ id: 'ht-default', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }] as import('@timepick/shared').HourType[],
}))
vi.mock('@/hooks/useHourTypes', () => ({ useHourTypes: () => ({ data: hourTypesMock.list }) }))

// --- Tests ---

describe('CreateEventSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rend le formulaire Détails quand la sheet est ouverte', () => {
    render(<CreateEventSheet open={true} onOpenChange={vi.fn()} />)

    expect(screen.getByText('Nouvel événement')).toBeInTheDocument()
    expect(screen.getByLabelText(/Nom/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Créer' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Annuler' })).toBeInTheDocument()
  })

  it('ne rend rien quand la sheet est fermée', () => {
    render(<CreateEventSheet open={false} onOpenChange={vi.fn()} />)

    expect(screen.queryByText('Nouvel événement')).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Nom/i)).not.toBeInTheDocument()
  })

  it('appelle la mutation avec {name, description, opensAt} et navigue après succès', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    mockCreateEvent.mockResolvedValue({ id: 'event-123', name: 'Mon Événement' })

    render(<CreateEventSheet open={true} onOpenChange={onOpenChange} />)

    await user.type(screen.getByLabelText(/Nom/i), 'Mon Événement')
    await user.click(screen.getByRole('button', { name: 'Créer' }))

    await waitFor(() => {
      expect(mockCreateEvent).toHaveBeenCalledWith({
        name: 'Mon Événement',
        description: '',
        opensAt: null,
      })
      expect(onOpenChange).toHaveBeenCalledWith(false)
      expect(mockNavigate).toHaveBeenCalledWith('/admin/events/event-123/edit')
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith(
        'Événement créé — ajoutez vos créneaux et invités'
      )
    })
  })

  it('transmet la date d’ouverture saisie en instant de l’organisation (14h00 à Paris)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-02-01T09:00:00Z'))
    try {
      const user = userEvent.setup()
      mockCreateEvent.mockResolvedValue({ id: 'event-123', name: 'Mon Événement' })
      render(<CreateEventSheet open={true} onOpenChange={vi.fn()} />)

      await user.type(screen.getByLabelText(/Nom/i), 'Mon Événement')
      await user.click(screen.getByRole('switch', { name: /Date d'ouverture/i }))
      await user.click(screen.getByTestId('opensAt-input'))
      await user.click(within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '14' }))
      await user.keyboard('{Escape}')
      await user.click(screen.getByRole('button', { name: 'Créer' }))

      // 14h00 à Paris le 1er février = 13h00Z (14h00 à New York serait 19h00Z).
      await waitFor(() => {
        expect(mockCreateEvent).toHaveBeenCalledWith({
          name: 'Mon Événement',
          description: '',
          opensAt: '2026-02-01T13:00:00.000Z',
        })
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('affiche une erreur sur le champ Nom en cas de réponse 409 (nom déjà pris)', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    mockCreateEvent.mockRejectedValue({ response: { status: 409 } })

    render(<CreateEventSheet open={true} onOpenChange={onOpenChange} />)

    await user.type(screen.getByLabelText(/Nom/i), 'Événement existant')
    await user.click(screen.getByRole('button', { name: 'Créer' }))

    await waitFor(() => {
      expect(screen.getByText('Un événement porte déjà ce nom')).toBeInTheDocument()
    })
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(vi.mocked(toast.success)).not.toHaveBeenCalled()
  })

  it('n\'appelle pas la mutation si le formulaire est invalide (nom vide)', async () => {
    const user = userEvent.setup()

    render(<CreateEventSheet open={true} onOpenChange={vi.fn()} />)

    // Cliquer Créer sans remplir le nom — EventForm.submit() retourne null
    await user.click(screen.getByRole('button', { name: 'Créer' }))

    await waitFor(() => {
      expect(mockCreateEvent).not.toHaveBeenCalled()
      expect(screen.getByRole('alert')).toHaveTextContent(/nom.*requis/i)
    })
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('ferme la sheet au clic sur Annuler', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()

    render(<CreateEventSheet open={true} onOpenChange={onOpenChange} />)

    await user.click(screen.getByRole('button', { name: 'Annuler' }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mockCreateEvent).not.toHaveBeenCalled()
  })

  it('affiche un toast.error pour une erreur serveur non-409 (ex. 500)', async () => {
    const user = userEvent.setup()
    mockCreateEvent.mockRejectedValue({ response: { status: 500, data: { error: 'Boom' } } })

    render(<CreateEventSheet open={true} onOpenChange={vi.fn()} />)

    await user.type(screen.getByLabelText(/Nom/i), 'Événement valide')
    await user.click(screen.getByRole('button', { name: 'Créer' }))

    await waitFor(() => {
      expect(vi.mocked(toast.error)).toHaveBeenCalled()
    })
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('affiche un toast.error en cas d\'erreur réseau (pas de response)', async () => {
    const user = userEvent.setup()
    mockCreateEvent.mockRejectedValue(new Error('Network Error'))

    render(<CreateEventSheet open={true} onOpenChange={vi.fn()} />)

    await user.type(screen.getByLabelText(/Nom/i), 'Événement valide')
    await user.click(screen.getByRole('button', { name: 'Créer' }))

    await waitFor(() => {
      expect(vi.mocked(toast.error)).toHaveBeenCalled()
    })
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('mention « Heures de … » (FR86) dans l’en-tête, à côté du titre, rattachée au champ date d’ouverture', () => {
    render(<CreateEventSheet open={true} onOpenChange={vi.fn()} />)
    const note = screen.getByText('Heures de Paris')
    expect(note).toHaveAttribute('id', 'opensAt-hours-note')
    expect(screen.getByRole('heading', { name: 'Nouvel événement' }).parentElement).toContainElement(note)
    expect(screen.getByTestId('opensAt-input')).toHaveAttribute('aria-describedby', 'opensAt-hours-note')
  })

  it('aucune mention quand les décalages coïncident (Toronto, process à New York)', () => {
    setOrgTimezone('America/Toronto')
    try {
      render(<CreateEventSheet open={true} onOpenChange={vi.fn()} />)
      expect(screen.queryByText(/^Heures de/)).not.toBeInTheDocument()
      expect(screen.getByTestId('opensAt-input')).not.toHaveAttribute('aria-describedby')
    } finally {
      setOrgTimezone('Europe/Paris')
    }
  })
})

describe('CreateEventSheet — type d’heures (FR90)', () => {
  it('deux types : crée l’événement avec le type choisi', async () => {
    hourTypesMock.list = [
      { id: 'ht-default', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true },
      { id: 'ht-asso', name: 'Associatives', code: 'A', color: 'amber' as const, isDefault: false },
    ]
    const user = userEvent.setup()
    mockCreateEvent.mockResolvedValue({ id: 'event-9', name: 'Kermesse' })
    render(<CreateEventSheet open={true} onOpenChange={vi.fn()} />)

    await user.type(screen.getByLabelText(/Nom/i), 'Kermesse')
    await user.click(screen.getByRole('radio', { name: 'Associatives' }))
    await user.click(screen.getByRole('button', { name: 'Créer' }))

    await waitFor(() =>
      expect(mockCreateEvent).toHaveBeenCalledWith(expect.objectContaining({ name: 'Kermesse', hourTypeId: 'ht-asso' })),
    )
  })
})
