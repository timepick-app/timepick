import type { ReactNode } from 'react'
import { renderHook, act, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useEvents, useUpdateEvent } from '../useEvents'
import { useAdminSlots } from '../useAdminSlots'
import { useInvitationStatus } from '../useInvitationStatus'
import { useUsers } from '../useUsers'
import api from '../../services/api'

vi.mock('../../services/api', () => ({
  default: { put: vi.fn(), get: vi.fn() },
}))

const HOURS_KEYS = [['admin', 'hours'], ['admin', 'users'], ['me', 'hours'], ['admin', 'hour-types']]

// Une erreur ici démonte l'écran, donc le panneau ouvert et sa saisie.
describe('relecture ratée', () => {
  const LISTS = {
    événements: { key: ['events'], cached: [{ id: 'e1' }], use: () => { const q = useEvents(); return { rows: q.events, error: q.error, refetch: q.refetch } } },
    créneaux: { key: ['slots', 'e1'], cached: [{ id: 's1' }], use: () => { const q = useAdminSlots('e1'); return { rows: q.slots, error: q.error, refetch: q.refetch } } },
    invités: { key: ['invitationStatus', 'e1'], cached: [{ id: 'u1' }], use: () => { const q = useInvitationStatus('e1'); return { rows: q.users, error: q.error, refetch: q.refetch } } },
    membres: { key: ['users', {}], cached: { users: [{ id: 'u1' }] }, use: () => { const q = useUsers(); return { rows: q.users, error: q.error, refetch: q.refetch } } },
  }
  // 400 : `useUsers` réessaie trois fois les pannes sans statut.
  const failure = Object.assign(new Error('Network Error'), { response: { status: 400 } })

  function setup(use: () => { rows: unknown[]; error: unknown; refetch: () => Promise<unknown> }, seed?: (client: QueryClient) => void) {
    vi.mocked(api.get).mockRejectedValue(failure)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    seed?.(client)
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    return renderHook(use, { wrapper }).result
  }

  it.each(Object.entries(LISTS))('%s déjà lus : conservés, sans erreur', async (_name, { key, cached, use }) => {
    const result = setup(use, (client) => client.setQueryData(key, cached))
    await act(async () => {
      await result.current.refetch()
    })
    expect(result.current.rows).toHaveLength(1)
    expect(result.current.error).toBeNull()
  })

  it.each(Object.entries(LISTS))('%s jamais lus : erreur', async (_name, { use }) => {
    const result = setup(use)
    await waitFor(() => expect(result.current.error).toBeTruthy())
  })
})

describe('useUpdateEvent — reclassement (FR91)', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.clearAllMocks()
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    vi.mocked(api.put).mockResolvedValue({ data: { data: { id: 'evt-1', updatedAt: '2026-12-05T10:00:00Z' } } })
  })

  async function update(data: Parameters<ReturnType<typeof useUpdateEvent>['updateEvent']>[1]) {
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useUpdateEvent(), { wrapper })
    await act(async () => {
      await result.current.updateEvent('evt-1', data)
    })
    return invalidateSpy.mock.calls.map((call) => (call[0] as { queryKey?: unknown[] } | undefined)?.queryKey).filter(Boolean)
  }

  it('type changé : les heures reclassées sont relues', async () => {
    expect(await update({ hourTypeId: 'ht-asso' })).toEqual(expect.arrayContaining(HOURS_KEYS))
  })

  it('type inchangé : les heures ne sont pas relues', async () => {
    const keys = await update({ name: 'Kermesse' })
    for (const key of HOURS_KEYS) expect(keys).not.toContainEqual(key)
  })
})
