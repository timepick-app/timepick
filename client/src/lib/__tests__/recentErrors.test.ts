import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RecentErrors from '../recentErrors'

let mod: typeof RecentErrors

describe('recentErrors — tampon joint aux signalements', () => {
  beforeEach(async () => {
    // Import dynamique voulu : le tampon est un état de module, un module neuf par test.
    vi.resetModules()
    mod = await import('../recentErrors')
  })

  it('ne garde que les 10 dernières erreurs, messages tronqués à 300 caractères', () => {
    for (let i = 0; i < 12; i++) mod.recordRuntimeError('react', new Error(`e${i}`))
    mod.recordRuntimeError('window', 'x'.repeat(400))

    const errors = mod.recentErrors()
    expect(errors).toHaveLength(10)
    expect(errors[0]).toMatchObject({ kind: 'react', message: 'Error: e3' })
    expect(errors[9]).toMatchObject({ kind: 'window' })
    expect(errors[9].kind !== 'api' && errors[9].message).toHaveLength(300)
  })

  it("retient une requête d'API sans ses paramètres, avec statut et code", () => {
    mod.recordApiError({
      config: { method: 'post', url: '/admin/users?email=a@b.fr#x' },
      response: { status: 409, data: { error: { code: 'USER_EXISTS', message: '…' } } },
    })

    expect(mod.recentErrors()).toEqual([
      expect.objectContaining({ kind: 'api', method: 'POST', url: '/admin/users', status: 409, code: 'USER_EXISTS' }),
    ])
  })

  it('ignore les requêtes annulées et le parcours de connexion', () => {
    mod.recordApiError({ code: 'ERR_CANCELED', config: { url: '/me/events' } })
    mod.recordApiError({ config: { url: '/auth/verify?token=secret' }, response: { status: 401 } })

    expect(mod.recentErrors()).toEqual([])
  })

  it('panne réseau : statut et code nuls', () => {
    mod.recordApiError({ code: 'ERR_NETWORK', config: { method: 'get', url: '/me/events' } })

    expect(mod.recentErrors()[0]).toMatchObject({ kind: 'api', status: null, code: null })
  })
})
