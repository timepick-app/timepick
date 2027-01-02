import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getCoreRowModel, useReactTable, type RowSelectionState } from '@tanstack/react-table'
import type { HoursImpact } from '@timepick/shared'
import { UsersBulkActions } from '../UsersBulkActions'
import type { User } from '@/types/user'

const mockMutate = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/useUsers', () => ({
  useBulkDeleteUsers: () => ({ mutate: mockMutate, isPending: false }),
}))
// Action « Groupe » testée à part (memberGroups.test.tsx).
vi.mock('../BulkGroupDialog', () => ({ BulkGroupDialog: () => null }))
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

const user = (id: string, role: User['role'] = 'user'): User => ({
  id,
  email: `${id}@example.com`,
  firstName: id,
  lastName: 'Test',
  role,
  createdAt: '2026-01-01T00:00:00Z',
})
const USERS = [user('u2'), user('u1'), user('me', 'admin')]

/** Tableau réel à sélection contrôlée : la barre groupée lit sa sélection. */
function Harness({ selected, currentUserId }: { selected: string[]; currentUserId?: string }) {
  const [rowSelection, setRowSelection] = useState<RowSelectionState>(
    Object.fromEntries(selected.map((id) => [id, true])),
  )
  const table = useReactTable({
    data: USERS,
    columns: [],
    state: { rowSelection },
    enableRowSelection: true,
    getRowId: (row) => row.id,
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
  })
  return <UsersBulkActions table={table} currentUserId={currentUserId} />
}

function renderBar(selected: string[], currentUserId = 'me') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness selected={selected} currentUserId={currentUserId} />
    </QueryClientProvider>,
  )
}

/** Ouvre le dialogue de confirmation depuis la barre d'actions groupées. */
async function openDialog() {
  const toolbar = screen.getByRole('toolbar', { name: 'Actions groupées' })
  fireEvent.click(within(toolbar).getByRole('button', { name: /Supprimer/ }))
  return screen.findByRole('alertdialog')
}

describe('UsersBulkActions — avertissement d’heures réalisées (FR78)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiGet.mockResolvedValue(impactResponse(0, 0))
  })

  it('demande l’impact des membres sélectionnés, sans le compte connecté, et l’affiche', async () => {
    apiGet.mockResolvedValue(impactResponse(2290, 3))
    renderBar(['u2', 'u1', 'me'])

    const dialog = await openDialog()

    expect(await within(dialog).findByText('38h10')).toBeInTheDocument()
    expect(within(dialog).getByText(/3 participations passées ne compteront plus/)).toBeInTheDocument()
    expect(apiGet).toHaveBeenCalledWith('/admin/hours/impact', { params: { userIds: 'u1,u2' } })
  })

  it('n’affiche aucun avertissement d’heures sans heures réalisées', async () => {
    renderBar(['u1'])

    const dialog = await openDialog()

    const confirm = within(dialog).getByRole('button', { name: 'Supprimer' })
    await waitFor(() => expect(confirm).toBeEnabled())
    expect(within(dialog).queryByText(/disparaîtr/)).not.toBeInTheDocument()
  })

  it('exige la confirmation : rien n’est supprimé avant le chiffre, puis avant le clic', async () => {
    const pending = Promise.withResolvers<ImpactResponse>()
    apiGet.mockReturnValue(pending.promise)
    renderBar(['u1', 'u2'])

    const dialog = await openDialog()
    const confirm = within(dialog).getByRole('button', { name: 'Supprimer' })
    expect(confirm).toBeDisabled()
    expect(within(dialog).getByText('Vérification des heures concernées…')).toBeInTheDocument()
    fireEvent.click(confirm)
    expect(mockMutate).not.toHaveBeenCalled()

    pending.resolve(impactResponse(45, 1))
    expect(await within(dialog).findByText('0h45')).toBeInTheDocument()
    await waitFor(() => expect(confirm).toBeEnabled())
    expect(mockMutate).not.toHaveBeenCalled()

    fireEvent.click(confirm)
    expect(mockMutate).toHaveBeenCalledWith(['u2', 'u1'], expect.objectContaining({ onSuccess: expect.any(Function) }))
  })

  it('ne demande rien tant que le dialogue est fermé', () => {
    renderBar(['u1'])

    expect(screen.getByRole('toolbar', { name: 'Actions groupées' })).toBeInTheDocument()
    expect(apiGet).not.toHaveBeenCalled()
  })

  it('ne demande rien quand seul le compte connecté est sélectionné', async () => {
    renderBar(['me'])

    const dialog = await openDialog()

    expect(within(dialog).getByRole('button', { name: 'Supprimer' })).toBeEnabled()
    expect(apiGet).not.toHaveBeenCalled()
  })
})
