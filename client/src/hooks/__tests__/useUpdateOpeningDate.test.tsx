import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useUpdateOpeningDate } from '../useEvents'
import { setOrgTimezone } from '../../lib/orgTime'

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: vi.fn() } }))

vi.mock('../../services/api', () => ({
  default: { put: vi.fn() },
}))

import api from '../../services/api'

// Process en America/New_York (vitest.config.ts) ; organisation posée en
// Europe/Paris, America/Toronto quand le test le dit.
describe('useUpdateOpeningDate — toast de confirmation', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    vi.clearAllMocks()
    setOrgTimezone('Europe/Paris')
  })

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )

  async function saveOpeningDate(opensAt: string) {
    vi.mocked(api.put).mockResolvedValue({ data: { data: { id: 'evt-1', opensAt } } })
    const { result } = renderHook(() => useUpdateOpeningDate(), { wrapper })
    await result.current.updateOpeningDate('evt-1', opensAt)
  }

  it('annonce la date et l’heure dans le fuseau de l’organisation', async () => {
    // 31 janvier 23:00Z = 1er février 00h00 à Paris (CET), 18h00 à New York.
    await saveOpeningDate('2026-01-31T23:00:00Z')
    expect(toastSuccess).toHaveBeenCalledWith("Date d'ouverture fixée au 1 février 2026 à 00:00")
  })

  it('change de jour avec le fuseau de l’organisation (Toronto)', async () => {
    setOrgTimezone('America/Toronto')
    await saveOpeningDate('2026-01-31T23:00:00Z')
    expect(toastSuccess).toHaveBeenCalledWith("Date d'ouverture fixée au 31 janvier 2026 à 18:00")
  })
})
