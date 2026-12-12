import { renderHook, act, waitFor } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { AuthProvider, useAuth } from '../useAuth';
import api from '@/services/api';
import { AxiosError, AxiosHeaders } from 'axios';

// Note: localStorage.clear() is called in src/test/setup.ts before each test
// No need to call it here

describe('useAuth Hook', () => {
  // Réarme les mocks (api, fetch) après chaque test. Sans ce filet, un
  // mockRejectedValue* ou un vi.stubGlobal('fetch', ...) posé dans un test
  // continue de s'appliquer aux suivants si une assertion échoue avant
  // d'atteindre le nettoyage en fin de corps de test — un échec réel se
  // transforme alors en cascade de faux échecs.
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fournit le contexte d\'authentification', () => {
    const { result } = renderHook(() => useAuth(), {
      wrapper: AuthProvider,
    });

    expect(result.current).toBeDefined();
    expect(result.current.user).toBeNull();
    expect(result.current.token).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.isLoading).toBe(false);
  });

  it('login stocke le token et l\'user', async () => {
    const { result } = renderHook(() => useAuth(), {
      wrapper: AuthProvider,
    });

    const mockUser = {
      id: '123',
      email: 'test@example.com',
      firstName: 'Test',
      lastName: 'User',
      phone: '1234567890',
      role: 'user' as const,
    };

    act(() => {
      result.current.login('test-token', mockUser);
    });

    expect(result.current.token).toBe('test-token');
    expect(result.current.user).toEqual(mockUser);
    expect(result.current.isAuthenticated).toBe(true);

    // Vérifier localStorage
    expect(localStorage.getItem('auth_token')).toBe('test-token');
    expect(localStorage.getItem('auth_user')).toBe(JSON.stringify(mockUser));
  });

  it('logout nettoie le storage', () => {
    const { result } = renderHook(() => useAuth(), {
      wrapper: AuthProvider,
    });

    const mockUser = {
      id: '123',
      email: 'test@example.com',
      firstName: 'Test',
      lastName: 'User',
      phone: '1234567890',
      role: 'user' as const,
    };

    // D'abord login
    act(() => {
      result.current.login('test-token', mockUser);
    });

    expect(result.current.isAuthenticated).toBe(true);

    // Ensuite logout
    act(() => {
      result.current.logout();
    });

    expect(result.current.token).toBeNull();
    expect(result.current.user).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);

    // Vérifier localStorage est vidé
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(localStorage.getItem('auth_user')).toBeNull();
  });

  // AD-9 : renouvellement — jeton, loginTime et sessionTTL réécrits avec la réponse ;
  // 401 ⇒ déconnexion locale ; échec réseau ⇒ session intacte ; un seul POST en vol.
  describe('refreshSession', () => {
    const member = {
      id: '123',
      email: 'test@example.com',
      firstName: 'Test',
      lastName: 'User',
      phone: '1234567890',
      role: 'user' as const,
    };

    const loggedIn = () => {
      const hook = renderHook(() => useAuth(), { wrapper: AuthProvider });
      act(() => {
        hook.result.current.login('old-token', member, 7200);
      });
      return hook;
    };

    it('réécrit auth_token, loginTime et sessionTTL avec la réponse du serveur', async () => {
      vi.mocked(api.post).mockResolvedValueOnce({
        data: { data: { token: 'new-token', expiresAt: 1_800_000_000, sessionTTL: 2_592_000 } },
      });
      const { result } = loggedIn();

      await act(async () => {
        await result.current.refreshSession();
      });

      expect(result.current.token).toBe('new-token');
      expect(localStorage.getItem('auth_token')).toBe('new-token');
      expect(localStorage.getItem('sessionTTL')).toBe('2592000');
      expect(localStorage.getItem('loginTime')).toBe(String(1_800_000_000 - 2_592_000));
    });

    it('401 ⇒ déconnexion locale, sans révocation serveur', async () => {
      const unauthorized = new AxiosError('401', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 401, statusText: 'Unauthorized', headers: {}, config: { headers: new AxiosHeaders() }, data: {},
      });
      vi.mocked(api.post).mockRejectedValueOnce(unauthorized);
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      const { result } = loggedIn();

      await act(async () => {
        await expect(result.current.refreshSession()).rejects.toBe(unauthorized);
      });

      expect(result.current.isAuthenticated).toBe(false);
      expect(localStorage.getItem('auth_token')).toBeNull();
      expect(localStorage.getItem('auth_user')).toBeNull();
      expect(localStorage.getItem('loginTime')).toBeNull();
      // Déconnexion automatique : jamais de révocation serveur (F-085, gestes utilisateur seulement).
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('échec réseau ⇒ session intacte (jeton, utilisateur, loginTime)', async () => {
      vi.mocked(api.post).mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
      const { result } = loggedIn();
      const loginTime = localStorage.getItem('loginTime');

      await act(async () => {
        await expect(result.current.refreshSession()).rejects.toThrow('Network Error');
      });

      expect(result.current.isAuthenticated).toBe(true);
      expect(localStorage.getItem('auth_token')).toBe('old-token');
      expect(localStorage.getItem('loginTime')).toBe(loginTime);
      expect(localStorage.getItem('sessionTTL')).toBe('7200');
    });

    it('deux appels simultanés ⇒ un seul POST /auth/refresh', async () => {
      let resolve!: (value: unknown) => void;
      vi.mocked(api.post).mockReturnValueOnce(new Promise((r) => (resolve = r)) as never);
      const { result } = loggedIn();

      let first!: Promise<void>;
      let second!: Promise<void>;
      act(() => {
        first = result.current.refreshSession();
        second = result.current.refreshSession();
      });
      await act(async () => {
        resolve({ data: { data: { token: 't', expiresAt: 1_800_000_000, sessionTTL: 100 } } });
        await Promise.all([first, second]);
      });

      expect(api.post).toHaveBeenCalledTimes(1);
      expect(api.post).toHaveBeenCalledWith('/auth/refresh');
    });
  });

  it('récupère l\'utilisateur au montage si token et user sont valides', async () => {
    // Pré-remplir localStorage avec un JWT bien formé et un user complet
    const mockUser = {
      id: '123',
      email: 'test@example.com',
      firstName: 'Test',
      lastName: 'User',
      phone: '1234567890',
      role: 'user' as const,
    };

    localStorage.setItem('auth_token', 'aaa.bbb.ccc');
    localStorage.setItem('auth_user', JSON.stringify(mockUser));

    const { result } = renderHook(() => useAuth(), {
      wrapper: AuthProvider,
    });

    // Attendre que le chargement soit terminé
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.token).toBe('aaa.bbb.ccc');
    expect(result.current.user).toEqual(mockUser);
    expect(result.current.isAuthenticated).toBe(true);
  });

  it('purge localStorage si le role est invalide', async () => {
    // User avec role non reconnu → doit être purgé
    const badUser = {
      id: '456',
      email: 'admin@example.com',
      role: 'superadmin',
    };

    localStorage.setItem('auth_token', 'aaa.bbb.ccc');
    localStorage.setItem('auth_user', JSON.stringify(badUser));

    const { result } = renderHook(() => useAuth(), {
      wrapper: AuthProvider,
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    // Données corrompues → session non hydratée + localStorage purgé
    expect(result.current.isAuthenticated).toBe(false);
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(localStorage.getItem('auth_user')).toBeNull();
  });

  it('garde la session ouverte par une version antérieure (champ hasMemberAccess en trop)', async () => {
    const previousUser = {
      id: '789',
      email: 'user@example.com',
      role: 'user',
      hasMemberAccess: true,
    };

    localStorage.setItem('auth_token', 'aaa.bbb.ccc');
    localStorage.setItem('auth_user', JSON.stringify(previousUser));

    const { result } = renderHook(() => useAuth(), {
      wrapper: AuthProvider,
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.isAuthenticated).toBe(true);
    expect(localStorage.getItem('auth_token')).toBe('aaa.bbb.ccc');
  });

  it('hydrate correctement un admin valide (régression bootstrap)', async () => {
    // Cas cible : admin créé via /auth/verify bootstrap, JWT bien formé, champs complets
    const adminUser = {
      id: 'admin-1',
      email: 'admin@timepick.com',
      role: 'admin' as const,
    };

    localStorage.setItem('auth_token', 'aaa.bbb.ccc');
    localStorage.setItem('auth_user', JSON.stringify(adminUser));

    const { result } = renderHook(() => useAuth(), {
      wrapper: AuthProvider,
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user).toEqual(adminUser);
    expect(result.current.token).toBe('aaa.bbb.ccc');
  });

  it('gère les données localStorage invalides', async () => {
    // Mettre des données invalides dans localStorage
    localStorage.setItem('auth_token', 'some-token');
    localStorage.setItem('auth_user', 'invalid-json{');

    const { result } = renderHook(() => useAuth(), {
      wrapper: AuthProvider,
    });

    // Attendre que le hook se stabilise
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    // Les données invalides doivent être nettoyées
    // Le token est aussi nettoyé car le user est invalide
    expect(result.current.token).toBeNull();
    expect(result.current.user).toBeNull();
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(localStorage.getItem('auth_user')).toBeNull();
  });

  it('lance une erreur si utilisé sans AuthProvider', () => {
    // Supprimer les avertissements console pour ce test
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => {
      renderHook(() => useAuth());
    }).toThrow('useAuth must be used within an AuthProvider');

    consoleSpy.mockRestore();
  });
});
