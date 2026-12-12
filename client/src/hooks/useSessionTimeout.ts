import { useState, useEffect, useRef } from 'react'

/**
 * Clés localStorage pour la persistance de session
 */
const LOGIN_TIME_KEY = 'loginTime'
const SESSION_TTL_KEY = 'sessionTTL'

/**
 * Seuils d'avertissement en secondes
 * Exportés pour être réutilisés dans AdminLayout
 */
const WARNING_THRESHOLD = 300 // 5 minutes
const CRITICAL_THRESHOLD = 60  // 1 minute

/**
 * Interface pour l'état du timeout de session
 */
export interface SessionTimeoutState {
  timeRemaining: number    // Secondes restantes
  isExpiringSoon: boolean  // T-5min ou moins
  isCritical: boolean      // T-1min ou moins
  isExpired: boolean       // T-0
}

/**
 * Charge loginTime et sessionTTL depuis localStorage.
 * Fonction pure (hors composant) : sert aussi d'init paresseux du state.
 */
function loadSessionData(): { loginTime: number | null; ttl: number | null } {
  const loginTimeStr = localStorage.getItem(LOGIN_TIME_KEY)
  const ttlStr = localStorage.getItem(SESSION_TTL_KEY)

  return {
    loginTime: loginTimeStr ? parseInt(loginTimeStr, 10) : null,
    ttl: ttlStr ? parseInt(ttlStr, 10) : null
  }
}

/**
 * Calcule le temps restant (en secondes) à partir des données de session.
 */
function calculateTimeRemaining(): number {
  const { loginTime, ttl } = loadSessionData()

  if (!loginTime || !ttl) {
    return 0
  }

  const now = Math.floor(Date.now() / 1000)
  const expiresAt = loginTime + ttl
  return Math.max(0, expiresAt - now)
}

/**
 * Moins de la moitié de la session reste-t-elle ? Seuil du renouvellement glissant
 * de la session membre (AD-9). Données absentes = session épuisée : renouveler.
 */
export function isSessionPastHalf(): boolean {
  const { ttl } = loadSessionData()
  if (!ttl) return true
  return calculateTimeRemaining() < ttl / 2
}

/**
 * Hook pour gérer le timeout de session avec avertissements
 *
 * Ce hook :
 * - Calcule le temps restant basé sur loginTime et sessionTTL stockés
 * - Met à jour l'état chaque seconde
 * - Gère la persistance au rechargement de page
 *
 * La prolongation passe par `useAuth().refreshSession`, qui réécrit le jeton,
 * `loginTime` et `sessionTTL` avec la réponse du serveur (AD-9).
 */
export function useSessionTimeout(): SessionTimeoutState {
  // Init paresseux depuis localStorage : pose la bonne valeur dès le 1er rendu
  // et évite un setState dans l'effet (et le double-rendu associé).
  const [timeRemaining, setTimeRemaining] = useState<number>(() => calculateTimeRemaining())
  const intervalRef = useRef<number | null>(null)

  // Mettre à jour le temps restant chaque seconde
  useEffect(() => {
    intervalRef.current = window.setInterval(() => {
      setTimeRemaining(calculateTimeRemaining())
    }, 1000)

    return () => {
      if (intervalRef.current !== null) {
        clearInterval(intervalRef.current)
      }
    }
  }, [])

  // Calculer les états dérivés
  const isExpiringSoon = timeRemaining > 0 && timeRemaining <= WARNING_THRESHOLD
  const isCritical = timeRemaining > 0 && timeRemaining <= CRITICAL_THRESHOLD
  const isExpired = timeRemaining === 0

  return {
    timeRemaining,
    isExpiringSoon,
    isCritical,
    isExpired,
  }
}

/**
 * Helper pour initialiser les données de session après connexion
 * À appeler après un login réussi
 */
export function initializeSessionData(sessionTTL: number): void {
  const now = Math.floor(Date.now() / 1000)
  localStorage.setItem(LOGIN_TIME_KEY, now.toString())
  localStorage.setItem(SESSION_TTL_KEY, sessionTTL.toString())
}

/**
 * Helper pour nettoyer les données de session après déconnexion
 */
export function clearSessionData(): void {
  localStorage.removeItem(LOGIN_TIME_KEY)
  localStorage.removeItem(SESSION_TTL_KEY)
}
