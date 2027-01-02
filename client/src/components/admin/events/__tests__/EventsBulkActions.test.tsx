import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getCoreRowModel, useReactTable, type RowSelectionState } from '@tanstack/react-table'
import type { HoursImpact } from '@timepick/shared'
import { EventsBulkActions } from '../EventsBulkActions'
import type { EventTableRow } from '../eventsColumns'

const mockMutate = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/useEvents', () => ({
  useBulkDeleteEvents: () => ({ mutate: mockMutate, isPending: false }),
}))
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

const event = (id: string): EventTableRow => ({
  id,
  name: `Événement ${id}`,
  description: null,
  isPublished: true,
  opensAt: null,
  hasCustomInvitation: false,
  hourTypeId: 'hour-type-default',
  periodStart: null,
  periodEnd: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
})
const EVENTS = [event('e2'), event('e1'), event('e3')]

/** Tableau réel à sélection contrôlée : la barre groupée lit sa sélection. */
function Harness({ selected }: { selected: string[] }) {
  const [rowSelection, setRowSelection] = useState<RowSelectionState>(
    Object.fromEntries(selected.map((id) => [id, true])),
  )
  const table = useReactTable({
    data: EVENTS,
    columns: [],
    state: { rowSelection },
    enableRowSelection: true,
    getRowId: (row) => row.id,
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
  })
  return <EventsBulkActions table={table} />
}

function renderBar(selected: string[]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness selected={selected} />
    </QueryClientProvider>,
  )
}

/** Ouvre le dialogue de confirmation depuis la barre d'actions groupées. */
async function openDialog() {
  const toolbar = screen.getByRole('toolbar', { name: 'Actions groupées' })
  fireEvent.click(within(toolbar).getByRole('button', { name: /Supprimer/ }))
  return screen.findByRole('alertdialog')
}

describe('EventsBulkActions — avertissement d’heures réalisées (FR78)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiGet.mockResolvedValue(impactResponse(0, 0))
  })

  it('demande l’impact des événements sélectionnés et l’affiche', async () => {
    apiGet.mockResolvedValue(impactResponse(4960, 8))
    renderBar(['e2', 'e1'])

    const dialog = await openDialog()

    expect(await within(dialog).findByText('82h40')).toBeInTheDocument()
    expect(within(dialog).getByText(/8 participations passées ne compteront plus/)).toBeInTheDocument()
    expect(apiGet).toHaveBeenCalledWith('/admin/hours/impact', { params: { eventIds: 'e1,e2' } })
  })

  it('n’affiche aucun avertissement d’heures sans heures réalisées', async () => {
    renderBar(['e3'])

    const dialog = await openDialog()

    const confirm = within(dialog).getByRole('button', { name: 'Supprimer' })
    await waitFor(() => expect(confirm).toBeEnabled())
    expect(within(dialog).queryByText(/disparaîtr/)).not.toBeInTheDocument()
  })

  it('exige la confirmation : rien n’est supprimé avant le chiffre, puis avant le clic', async () => {
    const pending = Promise.withResolvers<ImpactResponse>()
    apiGet.mockReturnValue(pending.promise)
    renderBar(['e1', 'e3'])

    const dialog = await openDialog()
    const confirm = within(dialog).getByRole('button', { name: 'Supprimer' })
    expect(confirm).toBeDisabled()
    expect(within(dialog).getByText('Vérification des heures concernées…')).toBeInTheDocument()
    fireEvent.click(confirm)
    expect(mockMutate).not.toHaveBeenCalled()

    pending.resolve(impactResponse(300, 1))
    expect(await within(dialog).findByText('5h')).toBeInTheDocument()
    await waitFor(() => expect(confirm).toBeEnabled())
    expect(mockMutate).not.toHaveBeenCalled()

    fireEvent.click(confirm)
    expect(mockMutate).toHaveBeenCalledWith(['e1', 'e3'], expect.objectContaining({ onSuccess: expect.any(Function) }))
  })

  it('ne demande rien tant que le dialogue est fermé', () => {
    renderBar(['e1'])

    expect(screen.getByRole('toolbar', { name: 'Actions groupées' })).toBeInTheDocument()
    expect(apiGet).not.toHaveBeenCalled()
  })
})
