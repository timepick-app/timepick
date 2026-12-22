import { renderHook, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { usePublicSlots } from '../usePublicSlots'

// Mock de l'API
vi.mock('../../services/api', () => ({
  default: {
    get: vi.fn(),
  },
}))

const mockApi = (await import('../../services/api')).default

const createWrapper = (queryClient: QueryClient) => {
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

describe('usePublicSlots - Gestion des erreurs avec retry (Story 8.3)', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false, // Désactiver le retry par défaut pour les tests
          gcTime: 0, // Nettoyer le cache immédiatement après inactivité
        },
      },
    })
    vi.clearAllMocks()
  })

  it.each([403, 404, 401])('ne réessaie pas pour les erreurs %i', async (status) => {
    vi.mocked(mockApi.get).mockRejectedValueOnce({ response: { status } })

    renderHook(() => usePublicSlots('test-uuid'), {
      wrapper: createWrapper(queryClient),
    })

    // Attendre que la requête soit faite et que l'erreur soit capturée
    await waitFor(
      () => {
        expect(mockApi.get).toHaveBeenCalled()
      },
      { timeout: 5000 }
    )

    // Il ne devrait y avoir qu'une seule tentative (pas de retry)
    expect(mockApi.get).toHaveBeenCalledTimes(1)
  })
})
