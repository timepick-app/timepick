import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useUpdatePollingConfig, secondsToMs, msToSeconds } from '../useUpdatePollingConfig'

// Mock de l'API
vi.mock('../../services/api', () => ({
  default: {
    put: vi.fn(),
  },
}))

const mockApi = (await import('../../services/api')).default
const mockPut = vi.mocked(mockApi.put)

describe('useUpdatePollingConfig', () => {
  let queryClient: QueryClient

  const wrapper = ({ children }: { children: React.ReactNode }) => {
    return React.createElement(QueryClientProvider, { client: queryClient }, children)
  }

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        mutations: {
          retry: false,
        },
      },
    })
    vi.clearAllMocks()
  })

  describe('secondsToMs', () => {
    it('convertit les secondes en millisecondes', () => {
      expect(secondsToMs(10)).toBe(10000)
      expect(secondsToMs(30)).toBe(30000)
      expect(secondsToMs(120)).toBe(120000)
    })
  })

  describe('msToSeconds', () => {
    it('convertit les millisecondes en secondes arrondies', () => {
      expect(msToSeconds(10000)).toBe(10)
      expect(msToSeconds(30000)).toBe(30)
      expect(msToSeconds(120000)).toBe(120)
      expect(msToSeconds(35500)).toBe(36) // Arrondi
    })
  })

  describe('useUpdatePollingConfig hook', () => {
    it('envoie une requête PUT avec les bonnes données', async () => {
      const invalidateQueriesSpy = vi.spyOn(queryClient, 'invalidateQueries')

      mockPut.mockResolvedValue({
        data: {
          data: {
            interval: 60000,
          },
        },
      })

      const { result } = renderHook(() => useUpdatePollingConfig(), { wrapper })

      result.current.mutate(60)

      await waitFor(() => {
        expect(mockPut).toHaveBeenCalledWith('/admin/config/polling-interval', {
          interval: 60000, // 60s en ms
        })
        expect(invalidateQueriesSpy).toHaveBeenCalledWith({
          queryKey: ['config', 'polling-interval'],
        })
      })
    })

    it('a un état isPending correct', async () => {
      let resolvePromise: (value: Awaited<ReturnType<typeof mockPut>>) => void
      mockPut.mockReturnValue(new Promise((resolve) => {
        resolvePromise = resolve
      }))

      const { result } = renderHook(() => useUpdatePollingConfig(), { wrapper })

      // Lancer la mutation
      result.current.mutate(60)

      // Attendre que l'état pending soit true
      await waitFor(() => {
        expect(result.current.isPending).toBe(true)
      })

      // Résoudre la promesse
      resolvePromise!({
        data: {
          data: { interval: 60000 },
        },
      })

      // Attendre que l'état pending redevienne false
      await waitFor(() => {
        expect(result.current.isPending).toBe(false)
      })
    })
  })
})
