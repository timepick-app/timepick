import { describe, it, expect, vi, beforeEach } from 'vitest'

const { init, getPublicConfig } = vi.hoisted(() => ({ init: vi.fn(), getPublicConfig: vi.fn() }))
vi.mock('@sentry/react', () => ({ init }))
vi.mock('@/services/api', () => ({ default: { defaults: { baseURL: '/api' } } }))
vi.mock('@/services/public-config.service', () => ({ getPublicConfig }))

import { buildSentryOptions, initErrorTracking, SENTRY_DATA_COLLECTION } from '../errorTracking'

describe('errorTracking', () => {
  beforeEach(() => {
    init.mockReset()
    getPublicConfig.mockReset()
  })

  it('sans DSN : aucune initialisation', async () => {
    getPublicConfig.mockResolvedValue({ sentryDsn: null })
    await initErrorTracking()
    expect(init).not.toHaveBeenCalled()
  })

  it('config injoignable : aucune initialisation, aucune exception', async () => {
    getPublicConfig.mockRejectedValue(new Error('network'))
    await expect(initErrorTracking()).resolves.toBeUndefined()
    expect(init).not.toHaveBeenCalled()
  })

  it('avec DSN : init via le tunnel same-origin, sans sessions ni rapports clients', async () => {
    getPublicConfig.mockResolvedValue({ sentryDsn: 'https://k@e.test/2' })
    await initErrorTracking()
    expect(init).toHaveBeenCalledTimes(1)
    const opts = init.mock.calls[0][0]
    expect(opts.dsn).toBe('https://k@e.test/2')
    expect(opts.tunnel).toBe('/api/telemetry')
    expect(opts.sendClientReports).toBe(false)
    expect(opts.release).toMatch(/^timepick@/)
    expect(opts).not.toHaveProperty('tracesSampleRate')
    const kept = opts.integrations([{ name: 'BrowserSession' }, { name: 'GlobalHandlers' }])
    expect(kept.map((i: { name: string }) => i.name)).toEqual(['GlobalHandlers'])
  })

  it('toutes les catégories de collecte sont coupées', () => {
    const c = SENTRY_DATA_COLLECTION
    expect([c.userInfo, c.cookies, c.httpHeaders, c.urlQueryParams, c.databaseQueryData, c.queues, c.stackFrameVariables])
      .toEqual(Array(7).fill(false))
    expect(c.httpBodies).toEqual([])
  })

  it('beforeSend / beforeBreadcrumb retirent les query strings', () => {
    const opts = buildSentryOptions('https://k@e.test/2', '/api')
    const event = opts.beforeSend!(
      {
        type: undefined,
        request: { url: 'https://demo.timepick.app/login?token=SECRET123' },
        breadcrumbs: [{ category: 'navigation', data: { from: '/a?email=t@x.fr', to: '/login?token=SECRET123' } }],
      },
      {},
    ) as { request: { url: string }; breadcrumbs: Array<{ data: unknown }> }
    expect(event.request.url).toBe('https://demo.timepick.app/login')
    expect(event.breadcrumbs[0].data).toEqual({ from: '/a', to: '/login' })
    const crumb = opts.beforeBreadcrumb!({ category: 'fetch', data: { url: '/api/x?email=t@x.fr' } }, {})
    expect(crumb?.data?.url).toBe('/api/x')
  })
})
