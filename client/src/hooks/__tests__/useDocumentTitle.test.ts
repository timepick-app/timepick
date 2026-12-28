import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useDocumentTitle } from '../useDocumentTitle';

// Mock react-router-dom
const mockLocation = {
  pathname: '/',
  search: '',
  hash: '',
  state: null,
};

vi.mock('react-router-dom', () => ({
  useLocation: () => mockLocation,
}));

const brand = vi.hoisted(() => ({ name: 'TimePick' }));
vi.mock('../useBrandName', () => ({ useBrandName: () => brand.name }));

describe('useDocumentTitle Hook', () => {
  const originalTitle = document.title;

  beforeEach(() => {
    // Reset document.title before each test
    document.title = '';
    mockLocation.pathname = '/';
    brand.name = 'TimePick';
  });

  afterEach(() => {
    // Restore original title after each test
    document.title = originalTitle;
  });

  describe('Static title from options', () => {
    it('sets document.title with custom title and app name suffix', () => {
      renderHook(() => useDocumentTitle({ title: 'Test Title' }));

      expect(document.title).toBe('Test Title - TimePick');
    });

    it('sets document.title with custom title only when includeAppName is false', () => {
      renderHook(() =>
        useDocumentTitle({ title: 'Test Title', includeAppName: false })
      );

      expect(document.title).toBe('Test Title');
    });
  });

  describe('Automatic title from route', () => {
    it.each([
      ['/login', 'Connexion - TimePick'],
      ['/admin', 'Tableau de bord - TimePick'],
      ['/admin/events', 'Événements - TimePick'],
      ['/admin/users', 'Membres - TimePick'],
      ['/admin/heures', 'Heures réalisées - TimePick'],
      ['/admin/feedback', 'Retours - TimePick'],
      ['/admin/settings', 'Paramètres - TimePick'],
      ['/verify', 'Vérification - TimePick'],
      ['/setup', 'Installation - TimePick'],
      ['/admin/events/123/edit', "Éditer l'événement - TimePick"],
      ['/events/550e8400-e29b-41d4-a716-446655440000', 'Événement - TimePick'],
    ])('sets title automatically from route %s', (pathname, expected) => {
      mockLocation.pathname = pathname;

      renderHook(() => useDocumentTitle());

      expect(document.title).toBe(expected);
    });

    it('does not change title for unknown routes', () => {
      mockLocation.pathname = '/unknown-route';

      renderHook(() => useDocumentTitle());

      // Title should remain empty (or unchanged) for unknown routes
      expect(document.title).toBe('');
    });
  });

  describe('Dynamic title changes', () => {
    it("suit le nom de l'organisation dès qu'il change", () => {
      const { rerender } = renderHook(() => useDocumentTitle({ title: 'Connexion' }));

      brand.name = 'Chorale du Marais';
      rerender();

      expect(document.title).toBe('Connexion - Chorale du Marais');
    });

    it('repose son titre quand un autre composant a changé celui du document entre-temps', () => {
      mockLocation.pathname = '/me';
      const { rerender } = renderHook(
        ({ skipAuto }) => useDocumentTitle({ skipAuto }),
        { initialProps: { skipAuto: false } }
      );

      mockLocation.pathname = '/me/events/abc';
      rerender({ skipAuto: true });
      document.title = 'Kermesse - TimePick';
      mockLocation.pathname = '/me';
      rerender({ skipAuto: false });

      expect(document.title).toBe('Mon agenda - TimePick');
    });
    it('updates document.title when title option changes reactively', () => {
      const { rerender } = renderHook(
        ({ title }) => useDocumentTitle({ title }),
        { initialProps: { title: 'Initial Title' } }
      );

      expect(document.title).toBe('Initial Title - TimePick');

      // Update the title
      rerender({ title: 'Updated Title' });

      expect(document.title).toBe('Updated Title - TimePick');
    });

    it('updates document.title when route changes', () => {
      mockLocation.pathname = '/login';

      const { rerender } = renderHook(() => useDocumentTitle());

      expect(document.title).toBe('Connexion - TimePick');

      // Simulate route change
      mockLocation.pathname = '/admin/events';
      rerender();

      expect(document.title).toBe('Événements - TimePick');
    });

    it('updates document.title when includeAppName changes', () => {
      const { rerender } = renderHook(
        ({ includeAppName }) =>
          useDocumentTitle({ title: 'Test', includeAppName }),
        { initialProps: { includeAppName: true } }
      );

      expect(document.title).toBe('Test - TimePick');

      // Change includeAppName to false
      rerender({ includeAppName: false });

      expect(document.title).toBe('Test');
    });
  });

  describe('skipAuto option', () => {
    it('does not change title from route when skipAuto is true', () => {
      mockLocation.pathname = '/login';
      document.title = 'Original Title';

      renderHook(() => useDocumentTitle({ skipAuto: true }));

      // Title should remain unchanged
      expect(document.title).toBe('Original Title');
    });

    it('allows custom title even with skipAuto', () => {
      mockLocation.pathname = '/login';

      renderHook(() => useDocumentTitle({ title: 'Custom', skipAuto: true }));

      expect(document.title).toBe('Custom - TimePick');
    });
  });

  describe('setTitle function', () => {

    it('setTitle updates document.title', () => {
      const { result } = renderHook(() => useDocumentTitle());

      act(() => {
        result.current.setTitle('Programmatically Set');
      });

      expect(document.title).toBe('Programmatically Set - TimePick');
    });

    it('setTitle respects includeAppName from hook options', () => {
      const { result } = renderHook(() =>
        useDocumentTitle({ includeAppName: false })
      );

      act(() => {
        result.current.setTitle('No Suffix');
      });

      expect(document.title).toBe('No Suffix');
    });

    it('setTitle can be called multiple times', () => {
      const { result } = renderHook(() => useDocumentTitle());

      act(() => {
        result.current.setTitle('First Title');
      });
      expect(document.title).toBe('First Title - TimePick');

      act(() => {
        result.current.setTitle('Second Title');
      });
      expect(document.title).toBe('Second Title - TimePick');
    });

    it('setTitle overrides route-based title', () => {
      mockLocation.pathname = '/login';

      const { result } = renderHook(() => useDocumentTitle());

      expect(document.title).toBe('Connexion - TimePick');

      act(() => {
        result.current.setTitle('Override Title');
      });

      expect(document.title).toBe('Override Title - TimePick');
    });
  });

  describe('Priority and edge cases', () => {
    it('custom title takes priority over route-based title', () => {
      mockLocation.pathname = '/login';

      renderHook(() => useDocumentTitle({ title: 'Custom Override' }));

      expect(document.title).toBe('Custom Override - TimePick');
    });

    it('handles empty string title', () => {
      renderHook(() => useDocumentTitle({ title: '' }));

      // Empty title should result in just the app name or remain empty
      // Based on the implementation, empty string is falsy and won't update
      expect(document.title).toBe('');
    });
  });

  describe('Multiple hook instances', () => {
    it('last mounted hook wins for document.title', () => {
      const { unmount: unmountFirst } = renderHook(() =>
        useDocumentTitle({ title: 'First Hook' })
      );

      expect(document.title).toBe('First Hook - TimePick');

      renderHook(() => useDocumentTitle({ title: 'Second Hook' }));

      expect(document.title).toBe('Second Hook - TimePick');

      unmountFirst();

      // Second hook should still control the title
      expect(document.title).toBe('Second Hook - TimePick');
    });
  });
});
