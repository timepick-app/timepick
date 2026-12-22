import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useViewMode } from '../useViewMode'

describe('useViewMode', () => {
  // Store original window properties
  const originalInnerWidth = window.innerWidth

  beforeEach(() => {
    vi.clearAllMocks()
    // Reset localStorage mock
    localStorage.clear()
  })

  afterEach(() => {
    // Restore window.innerWidth
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: originalInnerWidth,
    })
  })

  describe('Initial state', () => {
    it('returns calendar view for desktop by default (>= 768px)', () => {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 1024,
      })

      const { result } = renderHook(() => useViewMode('test-uuid'))

      expect(result.current.viewMode).toBe('calendar')
    })

    it('returns list view for mobile by default (< 768px)', () => {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 375,
      })

      const { result } = renderHook(() => useViewMode('test-uuid'))

      expect(result.current.viewMode).toBe('list')
    })
  })

  describe('localStorage persistence', () => {
    it.each(['list', 'week'] as const)('loads %s mode from localStorage on mount', (mode) => {
      localStorage.setItem('timepick-view-mode-test-uuid', JSON.stringify({
        version: 1,
        mode,
      }))

      const { result } = renderHook(() => useViewMode('test-uuid'))

      expect(result.current.viewMode).toBe(mode)
    })

    it.each([
      ['invalid JSON', 'invalid-json'],
      ['wrong version', JSON.stringify({ version: 2, mode: 'list' })],
      ['invalid mode', JSON.stringify({ version: 1, mode: 'invalid-mode' })],
    ])('ignores localStorage with %s and falls back to the device default', (_label, raw) => {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 1024,
      })
      localStorage.setItem('timepick-view-mode-test-uuid', raw)

      const { result } = renderHook(() => useViewMode('test-uuid'))

      expect(result.current.viewMode).toBe('calendar')
    })

    it.each(['list', 'week'] as const)('saves %s mode to localStorage on change', (mode) => {
      const { result } = renderHook(() => useViewMode('test-uuid'))

      act(() => {
        result.current.setViewMode(mode)
      })

      const stored = localStorage.getItem('timepick-view-mode-test-uuid')
      expect(stored).not.toBeNull()
      expect(JSON.parse(stored!)).toEqual({
        version: 1,
        mode,
      })
    })
  })

  describe('setViewMode', () => {
    it('updates viewMode state', () => {
      const { result } = renderHook(() => useViewMode('test-uuid'))

      expect(result.current.viewMode).toBe('calendar') // Desktop default

      act(() => {
        result.current.setViewMode('list')
      })

      expect(result.current.viewMode).toBe('list')
    })

    it('ignores invalid mode values', () => {
      const { result } = renderHook(() => useViewMode('test-uuid'))
      const initialMode = result.current.viewMode

      act(() => {
        // @ts-expect-error Testing invalid input
        result.current.setViewMode('invalid')
      })

      expect(result.current.viewMode).toBe(initialMode)
    })

    it.each([null, undefined])('does not save to localStorage when eventUuid is %s', (eventUuid) => {
      const { result } = renderHook(() => useViewMode(eventUuid))

      act(() => {
        result.current.setViewMode('list')
      })

      expect(localStorage.length).toBe(0)
    })
  })

  describe('Device detection (AC4 & AC5)', () => {
    it('defaults to calendar view at mobile breakpoint boundary (768px)', () => {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 768,
      })

      const { result } = renderHook(() => useViewMode('test-uuid'))

      expect(result.current.viewMode).toBe('calendar')
    })

    it('localStorage preference overrides device default', () => {
      // Set up mobile viewport
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 375,
      })

      // But user has previously selected calendar view
      localStorage.setItem('timepick-view-mode-test-uuid', JSON.stringify({
        version: 1,
        mode: 'calendar',
      }))

      const { result } = renderHook(() => useViewMode('test-uuid'))

      // Should use localStorage preference, not device default
      expect(result.current.viewMode).toBe('calendar')
    })
  })

  describe('Error handling', () => {
    it('handles localStorage quota exceeded gracefully', () => {
      const originalLocalStorage = window.localStorage
      const mockSetItem = vi.fn(() => {
        throw new Error('QuotaExceededError')
      })
      const mockConsoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})

      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: vi.fn(),
          setItem: mockSetItem,
          removeItem: vi.fn(),
          clear: vi.fn(),
          length: 0,
          key: vi.fn(),
        },
        writable: true,
        configurable: true,
      })

      const { result } = renderHook(() => useViewMode('test-uuid'))

      // Should not throw
      act(() => {
        result.current.setViewMode('list')
      })

      // State should still update even if localStorage fails
      expect(result.current.viewMode).toBe('list')

      mockConsoleWarn.mockRestore()

      // Restore original localStorage
      Object.defineProperty(window, 'localStorage', {
        value: originalLocalStorage,
        writable: true,
        configurable: true,
      })
    })

    it('handles localStorage read errors gracefully', () => {
      const originalLocalStorage = window.localStorage
      const mockGetItem = vi.fn(() => {
        throw new Error('Storage access denied')
      })
      const mockConsoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})

      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: mockGetItem,
          setItem: vi.fn(),
          removeItem: vi.fn(),
          clear: vi.fn(),
          length: 0,
          key: vi.fn(),
        },
        writable: true,
        configurable: true,
      })

      // Should not throw and should use default
      const { result } = renderHook(() => useViewMode('test-uuid'))

      expect(['calendar', 'list']).toContain(result.current.viewMode)

      mockConsoleWarn.mockRestore()

      // Restore original localStorage
      Object.defineProperty(window, 'localStorage', {
        value: originalLocalStorage,
        writable: true,
        configurable: true,
      })
    })
  })

  describe('Per-event isolation', () => {
    it('maintains separate preferences for different events', () => {
      // Clear localStorage before this test
      localStorage.clear()

      const { result: result1 } = renderHook(
        ({ uuid }) => useViewMode(uuid),
        { initialProps: { uuid: 'event-1' } }
      )
      const { result: result2 } = renderHook(
        ({ uuid }) => useViewMode(uuid),
        { initialProps: { uuid: 'event-2' } }
      )

      // Set different modes for each event
      act(() => {
        result1.current.setViewMode('calendar')
      })
      act(() => {
        result2.current.setViewMode('list')
      })

      // Verify each hook has its own state
      expect(result1.current.viewMode).toBe('calendar')
      expect(result2.current.viewMode).toBe('list')

      // Verify localStorage has separate entries
      const stored1 = JSON.parse(localStorage.getItem('timepick-view-mode-event-1')!)
      const stored2 = JSON.parse(localStorage.getItem('timepick-view-mode-event-2')!)

      expect(stored1.mode).toBe('calendar')
      expect(stored2.mode).toBe('list')
    })
  })
})
