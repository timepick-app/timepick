import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EventForm } from '../EventForm'
import type { EventFormRef } from '../EventForm'
import { setOrgTimezone } from '@/lib/orgTime'

// Tiptap/ProseMirror est inutilisable sous jsdom — cf. @/test/mockRichTextEditor.
vi.mock('@/components/ui/rich-text-editor', () => import('@/test/mockRichTextEditor'))

// Types d'heures : un seul par défaut (aucun champ rendu) ; les tests du type en posent deux.
const ONE_TYPE = [{ id: 'ht-default', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }]
const hourTypesMock = vi.hoisted(() => ({ list: [] as import('@timepick/shared').HourType[] }))
vi.mock('@/hooks/useHourTypes', () => ({ useHourTypes: () => ({ data: hourTypesMock.list }) }))

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

describe('EventForm', () => {
  const defaultProps = {
    isSubmitting: false
  }

  beforeEach(() => {
    vi.clearAllMocks()
    hourTypesMock.list = ONE_TYPE
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // ==========================================
  // Story 18.6: Tests pour interface simplifiée
  // ==========================================

  it('should render name and description fields only (no État field)', () => {
    render(<EventForm {...defaultProps} />)

    expect(screen.getByLabelText(/Nom/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Description/i)).toBeInTheDocument()

    // Story 18.6: Le champ État a été supprimé (géré hors de ce formulaire — EventEditActions en édition / EventCreateBanner en création)
    expect(screen.queryByLabelText(/État/i)).not.toBeInTheDocument()
    expect(screen.queryByText('Brouillon')).not.toBeInTheDocument()
    expect(screen.queryByText('Publié')).not.toBeInTheDocument()
  })

  it('should NOT have onCancel prop - Story 18.6', () => {
    // This test verifies the interface change
    // onCancel has been removed - buttons are handled by parent
    const onFormChange = vi.fn()
    render(<EventForm {...defaultProps} onFormChange={onFormChange} />)

    // Should NOT have an Annuler button inside the form
    expect(screen.queryByRole('button', { name: /Annuler/i })).not.toBeInTheDocument()
  })

  it('should render Date ouverture toggle (OFF by default)', () => {
    render(<EventForm {...defaultProps} />)

    // Le label "Date d'ouverture" est présent
    expect(screen.getByText(/Date d'ouverture/i)).toBeInTheDocument()
    // Le toggle switch pour la date d'ouverture est décoché par défaut
    const toggleButton = screen.getByRole('switch', { name: /Date d'ouverture/i })
    expect(toggleButton).toHaveAttribute('aria-checked', 'false')
  })

  it('should enable datetime input when Date ouverture toggle is ON', async () => {
    const user = userEvent.setup()
    render(<EventForm {...defaultProps} />)

    // Par défaut, le champ datetime est désactivé
    const datetimeInput = screen.getByTestId('opensAt-input')
    expect(datetimeInput).toBeDisabled()

    // Activer le toggle
    const toggleButton = screen.getByRole('switch', { name: /Date d'ouverture/i })
    await user.click(toggleButton)

    // Maintenant le champ est activé
    expect(datetimeInput).not.toBeDisabled()
  })

  // ==========================================
  // Ref-based submission tests (Story 18.6)
  // ==========================================

  it('should expose validate method via ref', async () => {
    const ref = { current: null as EventFormRef | null }
    render(<EventForm ref={ref} {...defaultProps} />)

    // Without name, should return false
    let isValid: boolean | undefined
    act(() => {
      isValid = ref.current?.validate()
    })

    expect(isValid).toBe(false)

    // Should show error message after state update
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/nom de l'événement est requis/i)
    })
  })

  it('should expose submit method via ref', async () => {
    const user = userEvent.setup()
    const ref = { current: null as EventFormRef | null }
    const onFormChange = vi.fn()

    render(<EventForm ref={ref} {...defaultProps} onFormChange={onFormChange} />)

    // Without name, submit should return null
    expect(ref.current?.submit()).toBeNull()

    // Type name
    const nameInput = screen.getByLabelText(/Nom/i)
    await user.type(nameInput, 'Mon Événement')

    // Now submit should return data
    const data = ref.current?.submit()
    expect(data).toEqual({
      name: 'Mon Événement',
      description: '',
      opensAt: null
    })
  })

  it('should expose getData method via ref', async () => {
    const user = userEvent.setup()
    const ref = { current: null as EventFormRef | null }
    const onFormChange = vi.fn()

    render(<EventForm ref={ref} {...defaultProps} onFormChange={onFormChange} />)

    // Initial data
    expect(ref.current?.getData()).toEqual({
      name: '',
      description: '',
      opensAt: null
    })

    // Type name and description
    await user.type(screen.getByLabelText(/Nom/i), 'Test Event')
    await user.type(screen.getByLabelText(/Description/i), 'Test Description')

    expect(ref.current?.getData()).toEqual({
      name: 'Test Event',
      description: 'Test Description',
      opensAt: null
    })
  })

  it('should NOT include isPublished in form data - Story 18.6', async () => {
    const user = userEvent.setup()
    const ref = { current: null as EventFormRef | null }

    render(<EventForm ref={ref} {...defaultProps} />)

    // Type name
    await user.type(screen.getByLabelText(/Nom/i), 'Test Event')

    const data = ref.current?.submit()
    // isPublished should NOT be in the data
    expect(data).not.toHaveProperty('isPublished')
    expect(data).toEqual({
      name: 'Test Event',
      description: '',
      opensAt: null
    })
  })

  // ==========================================
  // onFormChange callback tests
  // ==========================================

  it('should call onFormChange when form data changes', async () => {
    const user = userEvent.setup()
    const onFormChange = vi.fn()

    render(<EventForm {...defaultProps} onFormChange={onFormChange} />)

    // Type name
    await user.type(screen.getByLabelText(/Nom/i), 'A')

    // onFormChange should be called (for each character typed)
    expect(onFormChange).toHaveBeenCalled()
    const lastCall = onFormChange.mock.calls[onFormChange.mock.calls.length - 1][0]
    expect(lastCall.name).toBe('A')
  })

  // ==========================================
  // Disabled state tests
  // ==========================================

  it('should NOT have disabled prop - Story 18.x unified banner', () => {
    // The disabled prop has been removed - form is always editable after creation
    // Use isSubmitting for loading states only
    render(<EventForm {...defaultProps} />)

    // Fields should be enabled by default
    expect(screen.getByLabelText(/Nom/i)).not.toBeDisabled()
    expect(screen.getByLabelText(/Description/i)).not.toBeDisabled()
  })

  it('should disable all fields when isSubmitting is true', () => {
    render(<EventForm {...defaultProps} isSubmitting={true} />)

    expect(screen.getByLabelText(/Nom/i)).toBeDisabled()
    expect(screen.getByLabelText(/Description/i)).toBeDisabled()
    expect(screen.getByRole('switch', { name: /Date d'ouverture/i })).toBeDisabled()
  })

  // ==========================================
  // Validation tests
  // ==========================================

  it('should show validation error when name is empty and validate is called', async () => {
    const ref = { current: null as EventFormRef | null }
    render(<EventForm ref={ref} {...defaultProps} />)

    // Initially no error
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    // Call validate within act
    act(() => {
      ref.current?.validate()
    })

    // Wait for state update
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/nom de l'événement est requis/i)
    })
  })

  it('should hide validation error when user types in name field', async () => {
    const user = userEvent.setup()
    const ref = { current: null as EventFormRef | null }

    render(<EventForm ref={ref} {...defaultProps} />)

    // Trigger error
    act(() => {
      ref.current?.validate()
    })

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument()
    })

    // Type in name field
    await user.type(screen.getByLabelText(/Nom/i), 'Test')

    // Error should be hidden
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  it('should return true from validate when name has content', async () => {
    const user = userEvent.setup()
    const ref = { current: null as EventFormRef | null }

    render(<EventForm ref={ref} {...defaultProps} />)

    // Type name
    await user.type(screen.getByLabelText(/Nom/i), 'Valid Name')

    // Validate should return true
    expect(ref.current?.validate()).toBe(true)
  })

  // ==========================================
  // opensAt date tests
  // ==========================================

  it('active la date d’ouverture sur maintenant, jour et heure de l’organisation', async () => {
    // 03h30Z le 12 juin : 05h30 le 12 à Paris, 23h30 le 11 à New York (process).
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-06-12T03:30:00Z'))
    const user = userEvent.setup()
    const ref = { current: null as EventFormRef | null }

    render(<EventForm ref={ref} {...defaultProps} />)
    await user.click(screen.getByRole('switch', { name: /Date d'ouverture/i }))

    expect(ref.current?.getData().opensAt).toEqual({ day: '2026-06-12', time: '05:30' })
  })

  it('soumet la date d’ouverture saisie en instant de l’organisation (14h00 à Paris)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-02-01T09:00:00Z'))
    const user = userEvent.setup()
    const ref = { current: null as EventFormRef | null }

    render(<EventForm ref={ref} {...defaultProps} />)
    await user.type(screen.getByLabelText(/Nom/i), 'Test Event')
    await user.click(screen.getByRole('switch', { name: /Date d'ouverture/i }))
    await user.click(screen.getByTestId('opensAt-input'))
    await user.click(within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '14' }))

    // 14h00 à Paris le 1er février = 13h00Z (14h00 à New York serait 19h00Z).
    expect(ref.current?.submit()).toEqual({ name: 'Test Event', description: '', opensAt: '2026-02-01T13:00:00.000Z' })
  })

  it('refuse une heure d’ouverture inexistante : message sous le champ, rien à soumettre', async () => {
    // 00h30Z le 29 mars = 01h30 à Paris, juste avant le passage à l'heure d'été.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-03-29T00:30:00Z'))
    const user = userEvent.setup()
    const ref = { current: null as EventFormRef | null }

    render(<EventForm ref={ref} {...defaultProps} />)
    await user.type(screen.getByLabelText(/Nom/i), 'Test Event')
    await user.click(screen.getByRole('switch', { name: /Date d'ouverture/i }))
    await user.click(screen.getByTestId('opensAt-input'))
    await user.click(within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '02' }))

    expect(screen.getByRole('alert')).toHaveTextContent("02:30 n'existe pas le 29/03/2026 (changement d'heure)")
    expect(screen.getByTestId('opensAt-input')).toHaveAttribute('aria-describedby', 'opensAt-error opensAt-hours-note')
    let submitted: unknown
    act(() => {
      submitted = ref.current?.submit()
    })
    expect(submitted).toBeNull()
  })

  // ==========================================
  // External error tests (server-side errors)
  // ==========================================

  it('should display external nameError prop when provided', () => {
    render(<EventForm {...defaultProps} nameError="Un événement avec ce nom existe déjà" />)

    expect(screen.getByRole('alert')).toHaveTextContent('Un événement avec ce nom existe déjà')
  })

  it('should apply error styling to name input when nameError is provided', () => {
    render(<EventForm {...defaultProps} nameError="Duplicate name" />)

    const nameInput = screen.getByLabelText(/Nom/i)
    expect(nameInput).toHaveClass('border-destructive')
    expect(nameInput).toHaveAttribute('aria-invalid', 'true')
  })

  it('should clear external error when user types in name field', async () => {
    const user = userEvent.setup()
    const onClearNameError = vi.fn()

    render(<EventForm {...defaultProps} nameError="Duplicate name" onClearNameError={onClearNameError} />)

    // Error is initially shown
    expect(screen.getByRole('alert')).toBeInTheDocument()

    // Type in name field
    await user.type(screen.getByLabelText(/Nom/i), 'New')

    // Callback should be called to clear external error
    expect(onClearNameError).toHaveBeenCalled()
  })
})

describe('EventForm — type d’heures (FR90)', () => {
  const TWO_TYPES = [...ONE_TYPE, { id: 'ht-asso', name: 'Associatives', code: 'A', color: 'amber' as const, isDefault: false }]

  it('un seul type : aucun champ, aucun type envoyé (défaut posé par le serveur)', () => {
    hourTypesMock.list = ONE_TYPE
    const ref = { current: null as EventFormRef | null }
    render(<EventForm ref={ref} />)
    expect(screen.queryByText("Type d'heures")).not.toBeInTheDocument()
    fireName('Kermesse')
    expect(ref.current?.submit()).not.toHaveProperty('hourTypeId')
  })

  it('deux types : le défaut est présélectionné et envoyé ; un autre choix le remplace', async () => {
    hourTypesMock.list = TWO_TYPES
    const ref = { current: null as EventFormRef | null }
    render(<EventForm ref={ref} />)
    expect(screen.getByRole('radio', { name: 'Heures' })).toBeChecked()
    fireName('Kermesse')
    expect(ref.current?.submit()).toMatchObject({ hourTypeId: 'ht-default' })

    await userEvent.setup().click(screen.getByRole('radio', { name: 'Associatives' }))
    expect(ref.current?.submit()).toMatchObject({ hourTypeId: 'ht-asso' })
  })

  function fireName(name: string) {
    fireEvent.change(screen.getByLabelText(/Nom/i), { target: { value: name } })
  }
})
