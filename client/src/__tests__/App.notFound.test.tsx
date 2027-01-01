import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import App from '../App'

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn(), put: vi.fn() }))
vi.mock('@/services/api', () => ({ default: api, api }))
// jsdom n'a pas `matchMedia`.
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }))

describe('URL sans route', () => {
  beforeEach(() => {
    // Aucune route n'est rendue avant l'organisation (fuseau) ; le reste peut échouer.
    api.get.mockImplementation(async (url: string) => {
      if (url !== '/public/organization') throw new Error('hors ligne')
      return { data: { data: { name: 'Asso', logo: null, description: '', homepageFacade: false, timezone: 'Europe/Paris' } } }
    })
  })
  afterEach(() => window.history.pushState({}, '', '/'))

  it.each(['/admin/hours', '/me/inconnu', '/nimporte/quoi'])('%s : « Page introuvable » et un retour à l’accueil', async (url) => {
    window.history.pushState({}, '', url)
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Page introuvable' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: "Retour à l'accueil" })).toHaveAttribute('href', '/')
  })
})
