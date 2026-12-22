/**
 * Tests pour useDuplicateEvent hook
 * Story 10-4: Dupliquer un Événement
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import { useDuplicateEvent } from '../useEvents'

// Mock de l'API
vi.mock('../../services/api', () => ({
  default: {
    post: vi.fn()
  }
}))

import api from '../../services/api'
import type { AxiosResponse } from 'axios'
import { toast } from 'sonner'

// Get reference to mocked toast functions
const mockToast = vi.mocked(toast)

describe('useDuplicateEvent', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        mutations: {
          retry: false
        }
      }
    })
    vi.clearAllMocks()
  })

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      {children}
    </QueryClientProvider>
  )

  /**
   * T5.2: Tester que la mutation appelle le bon endpoint
   */
  it('should call POST, invalidate the events cache, show the success toast and expose newEventId', async () => {
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    const mockResponse = {
      data: {
        data: {
          id: 'new-event-id',
          name: 'Test Event (copie)',
          description: 'Original description',
          isPublished: false,
          opensAt: null,
          createdAt: '2026-01-26T10:00:00.000Z',
          updatedAt: '2026-01-26T10:00:00.000Z'
        }
      }
    }

    vi.mocked(api.post).mockResolvedValueOnce(mockResponse as unknown as AxiosResponse)

    const { result } = renderHook(() => useDuplicateEvent(), { wrapper })

    result.current.duplicateEvent('event-id-123')

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/admin/events/event-id-123/duplicate')
    })

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['events'] })
      expect(mockToast.success).toHaveBeenCalledWith('Événement dupliqué avec succès')
      expect(result.current.newEventId).toBe('new-event-id')
    })
  })



  /**
   * T5.5: Tester que l'échec affiche le message de repli, pas le message
   * serveur brut (forme plate sans code, `{ error: error.message }` côté
   * contrôleur `duplicateEvent`).
   */
  it('should show the fallback error toast, not the raw server message', async () => {
    vi.mocked(api.post).mockRejectedValueOnce({
      response: {
        data: {
          error: 'Événement non trouvé'
        }
      }
    } as unknown as AxiosResponse)

    const { result } = renderHook(() => useDuplicateEvent(), { wrapper })

    result.current.duplicateEvent('non-existent-id')

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalled()
    })

    const msg = vi.mocked(toast.error).mock.calls[0][0] as string
    expect(msg).toBe('La duplication a échoué. Aucune copie n\'a été créée, réessayez.')
    expect(msg).not.toContain('Événement non trouvé')
  })

  /**
   * T5.6: Tester le retour de isDuplicating
   */
  it('should return isDuplicating state', async () => {
    let resolveApi!: (value: AxiosResponse) => void

    vi.mocked(api.post).mockImplementationOnce(
      () => new Promise(resolve => {
        resolveApi = resolve
      })
    )

    const { result } = renderHook(() => useDuplicateEvent(), { wrapper })

    result.current.duplicateEvent('event-id-123')

    // Pendant la duplication, isDuplicating doit être true
    await waitFor(() => {
      expect(result.current.isDuplicating).toBe(true)
    })

    // Résoudre la promesse
    resolveApi({
      data: {
        data: {
          id: 'new-event-id',
          name: 'Test Event (copie)',
          description: 'Original description',
          isPublished: false,
          opensAt: null,
          createdAt: '2026-01-26T10:00:00.000Z',
          updatedAt: '2026-01-26T10:00:00.000Z'
        }
      }
    } as unknown as AxiosResponse)

    // Après la duplication, isDuplicating doit être false
    await waitFor(() => {
      expect(result.current.isDuplicating).toBe(false)
    })
  })

})
