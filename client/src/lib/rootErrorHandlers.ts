import type { ErrorInfo } from 'react'
import type { RootOptions } from 'react-dom/client'
import { reactErrorHandler } from '@sentry/react'
import { recordRuntimeError } from './recentErrors'

/**
 * Gestionnaires d'erreurs de la racine React (`createRoot`).
 *
 * - `onUncaughtError` remplace le défaut de React 19 (qui relayait à
 *   `window.onerror`) : l'erreur part au suivi d'erreurs et entre dans les
 *   dernières erreurs jointes à un signalement.
 * - `onCaughtError` (erreur interceptée par une limite d'erreur) : seulement
 *   retenue pour un signalement ; chaque limite décide elle-même de l'envoyer
 *   au suivi d'erreurs (`ErrorBoundary` le fait), jamais une seconde fois ici.
 *   Le journal par défaut de React, que ce gestionnaire remplace, est rétabli
 *   avec la pile des composants.
 */
export const rootErrorHandlers = {
  onUncaughtError: reactErrorHandler((error) => recordRuntimeError('react', error)),
  onCaughtError: (error: unknown, errorInfo: ErrorInfo) => {
    recordRuntimeError('react', error)
    console.error('[root] Erreur interceptée par une limite d’erreur', error, errorInfo.componentStack)
  },
} satisfies RootOptions
