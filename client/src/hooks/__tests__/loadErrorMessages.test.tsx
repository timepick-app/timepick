import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AxiosError } from 'axios'
import { describe, it, expect, vi } from 'vitest'
import type { ReactNode } from 'react'
import { useEvents } from '../useEvents'
import { useInvitationStatus } from '../useInvitationStatus'
import api from '../../services/api'

vi.mock('../../services/api', () => ({ default: { get: vi.fn() } }))

// Ces deux erreurs sont affichées telles quelles dans une bannière : une
// connexion coupée y montrait « Network Error ».
describe('échec de chargement : phrase française, jamais le texte d’axios', () => {
  it.each([
    ['invités', () => useInvitationStatus('evt-1'), /^Les invités n'ont pas pu être chargés\./],
    ['événements', () => useEvents(), /^Les événements n'ont pas pu être chargés\./],
  ] as const)('%s', async (_name, useHook, expected) => {
    vi.mocked(api.get).mockRejectedValue(new AxiosError('Network Error', 'ERR_NETWORK'))
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )

    const { result } = renderHook<{ error: string | null }, unknown>(useHook, { wrapper })

    await waitFor(() => expect(result.current.error).toMatch(expected))
  })
})
