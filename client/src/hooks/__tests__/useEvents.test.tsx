import type { ReactNode } from 'react'
import { renderHook, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useUpdateEvent } from '../useEvents'
import api from '../../services/api'

vi.mock('../../services/api', () => ({
  default: { put: vi.fn(), get: vi.fn() },
}))

const HOURS_KEYS = [['admin', 'hours'], ['admin', 'users'], ['me', 'hours'], ['admin', 'hour-types']]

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
