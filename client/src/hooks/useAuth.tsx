import { useState, useEffect, useRef, createContext, useContext, useCallback, type ReactNode } from 'react';
import { isAxiosError } from 'axios';
import type { User } from '@/types/user';
import { initializeSessionData, clearSessionData } from './useSessionTimeout';
import api from '@/services/api';
import { DEFAULT_SESSION_TTL } from './useMagicLinkConfig';

// AuthUser represents the minimal user data stored in localStorage
// (a subset of the full User type from types/user.ts)
export type AuthUser = Omit<User, 'createdAt' | 'updatedAt' | 'bookingCount'>;

interface AuthContextType {
  user: AuthUser | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (token: string, user: AuthUser, sessionTTL?: number) => void;
  logout: () => void;
  refreshSession: () => Promise<void>;
  updateAuthUser: (partial: Partial<AuthUser>) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const TOKEN_KEY = 'auth_token';
const USER_KEY = 'auth_user';

/**
 * Garde de forme pour AuthUser parsé depuis le localStorage.
 * Durcissement contre un état localStorage périmé/partiel (résidus de tests, ancienne version) —
 * évite d'hydrater une session corrompue et d'attacher un Bearer invalide. Les champs en trop
 * sont ignorés : une session ouverte par une version antérieure reste valide.
 */
function isValidStoredAuthUser(value: unknown): value is AuthUser {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' && v.id.length > 0 &&
    typeof v.email === 'string' &&
    (v.role === 'admin' || v.role === 'user')
  );
}

/**
 * Provider pour l'authentification
 * Gère le stockage du token et des infos utilisateur
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Au montage, vérifier si un token existe
  useEffect(() => {
    const storedToken = localStorage.getItem(TOKEN_KEY);
    const storedUser = localStorage.getItem(USER_KEY);

    if (storedToken && storedUser) {
      try {
        const parsedUser = JSON.parse(storedUser);
        if (!isValidStoredAuthUser(parsedUser)) {
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem(USER_KEY);
          clearSessionData();
        } else {
          // Réhydratation unique au montage depuis localStorage : rendre cet effet
          // conforme imposerait d'initialiser isLoading à false d'emblée, ce qui
          // supprimerait l'écran de chargement (cf. Booking.tsx) et risquerait une
          // régression du flux d'authentification. setState au montage assumé ici.
          // eslint-disable-next-line react-hooks/set-state-in-effect
          setToken(storedToken);
          setUser(parsedUser);
        }
      } catch {
        // Données JSON invalides, purger
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        clearSessionData();
      }
    }

    setIsLoading(false);
  }, []);

  const login = (newToken: string, userData: AuthUser, sessionTTL: number = DEFAULT_SESSION_TTL) => {
    setToken(newToken);
    setUser(userData);

    // Stocker dans localStorage
    localStorage.setItem(TOKEN_KEY, newToken);
    localStorage.setItem(USER_KEY, JSON.stringify(userData));

    // Initialiser les données de session pour useSessionTimeout
    initializeSessionData(sessionTTL);
  };

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);

    // Nettoyer localStorage
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    clearSessionData();

    // Clear emergency-session flag so a subsequent login on the same tab
    // doesn't inherit a stale banner trigger from a previous emergency session.
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('emergencySession');
    }
  }, []);

  // Un seul renouvellement en vol (AD-9) : le StrictMode joue deux fois l'effet de
  // MemberLayout, et un admin peut cliquer « Prolonger » pendant un renouvellement.
  const refreshInFlight = useRef<Promise<void> | null>(null);

  /**
   * Renouvelle la session (`POST /auth/refresh`) et réécrit jeton, `loginTime` et
   * `sessionTTL` avec la RÉPONSE — jamais déduits de `localStorage` (AD-9), sinon
   * `useSessionTimeout` afficherait « Session expirée » sur un jeton valide.
   * 401 ⇒ déconnexion locale (session révoquée, expirée ou plafond de 90 jours) ;
   * toute autre erreur (réseau, serveur) laisse la session intacte. Rejette dans
   * les deux cas, l'appelant décide d'en parler ou non.
   */
  const refreshSession = useCallback((): Promise<void> => {
    if (!refreshInFlight.current) {
      refreshInFlight.current = api
        .post<{ data: { token: string; expiresAt: number; sessionTTL: number } }>('/auth/refresh')
        .then((response) => {
          const { token: newToken, expiresAt, sessionTTL } = response.data.data;
          localStorage.setItem(TOKEN_KEY, newToken);
          localStorage.setItem('loginTime', String(expiresAt - sessionTTL));
          localStorage.setItem('sessionTTL', String(sessionTTL));
          setToken(newToken);
        })
        .catch((error: unknown) => {
          if (isAxiosError(error) && error.response?.status === 401) logout();
          throw error;
        })
        .finally(() => {
          refreshInFlight.current = null;
        });
    }
    return refreshInFlight.current;
  }, [logout]);

  // Met à jour l'utilisateur courant (contexte + localStorage) sans toucher au
  // token ni aux données de session. Utilisé après une modification de profil
  // pour que la carte NavUser reflète immédiatement le nouveau nom.
  const updateAuthUser = useCallback((partial: Partial<AuthUser>) => {
    setUser((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...partial };
      localStorage.setItem(USER_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const value: AuthContextType = {
    user,
    token,
    isAuthenticated: !!token && !!user,
    isLoading,
    login,
    logout,
    refreshSession,
    updateAuthUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Hook pour accéder au contexte d'authentification
 */
// eslint-disable-next-line react-refresh/only-export-components -- hook d'accès au contexte, co-localisé avec AuthProvider ; l'extraire imposerait une migration d'imports massive et casserait les mocks par chemin (~5 fichiers de test) pour un gain HMR nul sur ce fichier de base rarement édité.
export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);

  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }

  return context;
}
