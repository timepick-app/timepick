import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Exercise } from '@timepick/shared'
import type { OrgDay } from '@/lib/orgTime'
import { ExerciseFormDialog } from '../ExerciseFormDialog'

vi.mock('@/services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

// Le DatePicker (popover + grille) n'est pas l'objet du test : un champ texte
// `YYYY-MM-DD` qui respecte le même contrat `value: OrgDay | null` / `onChange`.
vi.mock('@/components/ui/date-picker', () => ({
  DatePicker: ({ id, value, onChange }: { id?: string; value: OrgDay | null; onChange: (d: OrgDay | null) => void }) => (
    <input id={id} value={value ?? ''} onChange={(e) => onChange((e.target.value || null) as OrgDay | null)} />
  ),
}))

import api from '@/services/api'

const ENDED: Exercise = {
  id: 'ex-ended',
  name: '2024-2025',
  startsOn: '2024-09-01',
  endsOn: '2025-08-31',
  isReference: true,
  isEnded: true,
}
const ONGOING: Exercise = {
  id: 'ex-ongoing',
  name: '2026-2027',
  startsOn: '2026-09-01',
  endsOn: '2027-08-31',
  isReference: false,
  isEnded: false,
}

function renderDialog(exercise: Exercise | null, open = true) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  const onOpenChange = vi.fn()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const utils = render(<ExerciseFormDialog exercise={exercise} open={open} onOpenChange={onOpenChange} />, {
    wrapper,
  })
  return { ...utils, onOpenChange, queryClient }
}

const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))

describe('ExerciseFormDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.post).mockImplementation(async (_url, body) => ({ data: { data: { ...ONGOING, ...(body as object) } } }))
    vi.mocked(api.put).mockImplementation(async (_url, body) => ({ data: { data: { ...ENDED, ...(body as object) } } }))
  })

  it("demande confirmation du recalcul avant de modifier les dates d'un exercice terminé", async () => {
    const { onOpenChange } = renderDialog(ENDED)
    fireEvent.change(screen.getByLabelText('Fin (incluse)'), { target: { value: '2025-07-31' } })
    submit()

    expect(await screen.findByText('Recalculer les heures de cet exercice ?')).toBeInTheDocument()
    expect(api.put).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Modifier les dates' }))

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/admin/exercises/ex-ended', {
        name: '2024-2025',
        startsOn: '2024-09-01',
        endsOn: '2025-07-31',
      }),
    )
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('enregistre sans confirmation le simple renommage d’un exercice terminé', async () => {
    renderDialog(ENDED)
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Année 2024-2025' } })
    submit()

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/admin/exercises/ex-ended', {
        name: 'Année 2024-2025',
        startsOn: '2024-09-01',
        endsOn: '2025-08-31',
      }),
    )
    expect(screen.queryByText('Recalculer les heures de cet exercice ?')).not.toBeInTheDocument()
  })

  it("enregistre sans confirmation les dates d'un exercice non terminé", async () => {
    renderDialog(ONGOING)
    fireEvent.change(screen.getByLabelText('Début'), { target: { value: '2026-10-01' } })
    submit()

    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/admin/exercises/ex-ongoing', expect.anything()))
    expect(screen.queryByText('Recalculer les heures de cet exercice ?')).not.toBeInTheDocument()
  })

  it('crée un exercice par POST, jamais par PUT', async () => {
    renderDialog(null)
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: ' T1 ' } })
    fireEvent.change(screen.getByLabelText('Début'), { target: { value: '2026-09-01' } })
    fireEvent.change(screen.getByLabelText('Fin (incluse)'), { target: { value: '2026-12-31' } })
    submit()

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/admin/exercises', {
        name: 'T1',
        startsOn: '2026-09-01',
        endsOn: '2026-12-31',
      }),
    )
    expect(api.put).not.toHaveBeenCalled()
  })

  it("après l'enregistrement, relit la liste admin et le Mon agenda d'un administrateur membre", async () => {
    const { queryClient } = renderDialog(ONGOING)
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Année 2026-2027' } })
    submit()

    // Les trois mutations d'exercice passent par le même helper d'invalidation.
    await waitFor(() =>
      expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
        expect.arrayContaining([
          ['admin', 'exercises'],
          ['me', 'exercises'],
          ['me', 'slots'],
        ]),
      ),
    )
  })

  it('bloque l’enregistrement quand la fin précède le début, motif rattaché au bouton', () => {
    renderDialog(ONGOING)
    fireEvent.change(screen.getByLabelText('Début'), { target: { value: '2027-09-01' } })

    const button = screen.getByRole('button', { name: 'Enregistrer' })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription('La date de fin doit être égale ou postérieure à la date de début.')
  })

  it("repart de l'exercice courant à chaque ouverture", () => {
    const { rerender } = renderDialog(ENDED)
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'saisie abandonnée' } })

    rerender(<ExerciseFormDialog exercise={ENDED} open={false} onOpenChange={vi.fn()} />)
    rerender(<ExerciseFormDialog exercise={ONGOING} open onOpenChange={vi.fn()} />)

    expect(screen.getByLabelText('Nom')).toHaveValue('2026-2027')
    expect(screen.getByLabelText('Début')).toHaveValue('2026-09-01')
  })
})
