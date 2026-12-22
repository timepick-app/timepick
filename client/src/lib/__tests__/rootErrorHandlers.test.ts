import { describe, expect, it, vi } from 'vitest'

const { captured } = vi.hoisted(() => ({ captured: vi.fn() }))
// `reactErrorHandler` réel : envoie au suivi d'erreurs, puis appelle le rappel.
vi.mock('@sentry/react', () => ({
  reactErrorHandler: (callback: (error: unknown, info: unknown, eventId: string) => void) => (error: unknown, info: unknown) => {
    captured(error)
    callback(error, info, 'event-id')
  },
}))

import { rootErrorHandlers } from '../rootErrorHandlers'
import { recentErrors } from '../recentErrors'

const info = { componentStack: '\n    at Boom' }

describe('rootErrorHandlers — erreurs de la racine React', () => {
  it('erreur non interceptée : envoyée au suivi et retenue pour un signalement', () => {
    rootErrorHandlers.onUncaughtError(new Error('non interceptée'), info)

    expect(captured).toHaveBeenCalledTimes(1)
    expect(recentErrors().at(-1)).toMatchObject({ kind: 'react', message: 'Error: non interceptée' })
  })

  it('erreur interceptée par une limite : retenue et journalisée, jamais envoyée une seconde fois au suivi', () => {
    captured.mockClear()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    rootErrorHandlers.onCaughtError(new Error('interceptée'), info)

    expect(captured).not.toHaveBeenCalled()
    expect(recentErrors().at(-1)).toMatchObject({ kind: 'react', message: 'Error: interceptée' })
    expect(log).toHaveBeenCalledWith(expect.stringContaining('[root]'), expect.any(Error), info.componentStack)
    log.mockRestore()
  })
})
