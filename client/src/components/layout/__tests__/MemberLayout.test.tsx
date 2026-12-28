import { StrictMode } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactNode } from 'react'
import type { MemberEvent } from '@/types/member'
import { MemberLayout } from '../MemberLayout'
import { OrgHoursNote } from '@/components/OrgHoursNote'

// --- Mocks contrôlables (hoisted pour préserver l'ordre de vi.mock) -----------

const { mockAuth, mockEvents, mockLocation, captured } = vi.hoisted(() => ({
  mockAuth: {
    isAuthenticated: true,
    isLoading: false,
    user: null as { role: 'user' | 'admin' } | null,
    refreshSession: vi.fn<() => Promise<void>>(),
  },
  mockEvents: { data: undefined as MemberEvent[] | undefined },
  mockLocation: { pathname: '/me' },
  captured: { props: null as Record<string, unknown> | null },
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => mockAuth,
}))

const { openHourEntryForm } = vi.hoisted(() => ({ openHourEntryForm: vi.fn() }))
vi.mock('@/components/hours/HourEntryFormProvider', () => ({
  HourEntryFormProvider: ({ children }: { children: ReactNode }) => <div data-testid="hour-entry-host">{children}</div>,
  useHourEntryForm: () => ({ open: openHourEntryForm }),
}))

vi.mock('@/components/hours/MemberExerciseSelect', () => ({
  MemberExerciseSelect: () => <div data-testid="exercise-select" />,
}))

vi.mock('@/hooks/useMyEvents', () => ({
  useMyEvents: () => mockEvents,
}))

vi.mock('react-router-dom', () => ({
  Outlet: () => <div data-testid="outlet" />,
  useLocation: () => mockLocation,
  Navigate: ({ to }: { to: string }) => (
    <div data-testid="navigate" data-to={to} />
  ),
}))

// AppShell capturé : on rend header + contentTop + children pour pouvoir
// inspected les props ET le contenu (header « Espace membre », banner session).
vi.mock('../AppShell', () => ({
  AppShell: (props: Record<string, unknown> & { children?: ReactNode }) => {
    captured.props = props
    return (
      <div data-testid="appshell">
        {props.header as ReactNode}
        {props.contentTop as ReactNode}
        {props.children as ReactNode}
      </div>
    )
  },
}))

// pageTitle.ts est pur (aucun import React) — on laisse le vrai module tourner.

const futureEvent: MemberEvent = {
  uuid: 'u1',
  name: 'Futur',
  startDate: '2026-12-01T10:00:00Z',
  endDate: '2026-12-01T12:00:00Z',
  myBookingCount: 1,
  isUpcoming: true, hourTypeId: 'ht-1',
}
const pastEvent: MemberEvent = {
  uuid: 'p1',
  name: 'Passé',
  startDate: '2026-01-01T10:00:00Z',
  endDate: '2026-01-01T12:00:00Z',
  myBookingCount: 0,
  isUpcoming: false, hourTypeId: 'ht-1',
}

vi.mock('@/hooks/useBrandName', () => ({ useBrandName: () => 'TimePick' }))

describe('MemberLayout', () => {
  beforeEach(() => {
    captured.props = null
    mockAuth.isAuthenticated = true
    mockAuth.isLoading = false
    mockEvents.data = undefined
    mockLocation.pathname = '/me'
    mockAuth.user = null
    mockAuth.refreshSession.mockReset().mockResolvedValue(undefined)
  })

  it('AC4 : 0 événement → « Mon agenda » puis « Mes heures », aucun en-tête de section', () => {
    mockEvents.data = []
    render(<MemberLayout />)

    const items = captured.props?.items as Array<{ id: string; label?: string; href?: string; collapsible?: boolean }>
    expect(items.map((item) => [item.label, item.href])).toEqual([
      ['Mon agenda', '/me'],
      ['Mes heures', '/me/heures'],
    ])
    expect(items.some((item) => 'collapsible' in item)).toBe(false)
  })

  it('AC4 : cache en cours (data undefined) → « Mon agenda » et « Mes heures » sans crasher', () => {
    mockEvents.data = undefined
    render(<MemberLayout />)

    const items = captured.props?.items as Array<{ label?: string }>
    expect(items.map((item) => item.label)).toEqual(['Mon agenda', 'Mes heures'])
  })

  it('AC2 : événements présents → Mon agenda, Mes heures, puis « À venir » et « Passés »', () => {
    mockEvents.data = [futureEvent, pastEvent]
    render(<MemberLayout />)

    const items = captured.props?.items as Array<{ id: string; label: string; collapsible?: boolean; links?: unknown[] }>
    expect(items.map((item) => item.label)).toEqual(['Mon agenda', 'Mes heures', 'À venir', 'Passés'])
    const upcoming = items.find((i) => i.id === 'me-upcoming')
    const past = items.find((i) => i.id === 'me-past')
    expect(upcoming?.label).toBe('À venir')
    expect(upcoming?.collapsible).toBe(false)
    expect(past?.label).toBe('Passés')
    expect(past?.collapsible).toBe(true)
  })

  it('D7 : tri null-safe — « À venir » startDate ASC nulls last, « Passés » startDate DESC nulls last', () => {
    mockEvents.data = [
      // À venir, fournis dans le désordre + un sans créneau actif (startDate null).
      { uuid: 'up-late', name: 'Up tardif', startDate: '2026-12-20T10:00:00Z', endDate: null, myBookingCount: 0, isUpcoming: true, hourTypeId: 'ht-1' },
      { uuid: 'up-null', name: 'Up sans créneau', startDate: null, endDate: null, myBookingCount: 0, isUpcoming: true, hourTypeId: 'ht-1' },
      { uuid: 'up-early', name: 'Up tôt', startDate: '2026-12-01T10:00:00Z', endDate: null, myBookingCount: 0, isUpcoming: true, hourTypeId: 'ht-1' },
      // Passés dans le désordre + un sans créneau actif.
      { uuid: 'past-old', name: 'Passé ancien', startDate: '2026-01-01T10:00:00Z', endDate: null, myBookingCount: 0, isUpcoming: false, hourTypeId: 'ht-1' },
      { uuid: 'past-null', name: 'Passé sans créneau', startDate: null, endDate: null, myBookingCount: 0, isUpcoming: false, hourTypeId: 'ht-1' },
      { uuid: 'past-recent', name: 'Passé récent', startDate: '2026-06-01T10:00:00Z', endDate: null, myBookingCount: 0, isUpcoming: false, hourTypeId: 'ht-1' },
    ]
    render(<MemberLayout />)

    const items = captured.props?.items as Array<{ id: string; links?: Array<{ href: string }> }>
    const upcoming = items.find((i) => i.id === 'me-upcoming')
    const past = items.find((i) => i.id === 'me-past')
    // ASC, nulls last : tôt → tardif → null.
    expect(upcoming?.links?.map((l) => l.href)).toEqual([
      '/me/events/up-early',
      '/me/events/up-late',
      '/me/events/up-null',
    ])
    // DESC, nulls last : récent → ancien → null.
    expect(past?.links?.map((l) => l.href)).toEqual([
      '/me/events/past-recent',
      '/me/events/past-old',
      '/me/events/past-null',
    ])
  })

  it('AC1 : passe profilePath="/me/profile" et le header « Espace membre » à AppShell', () => {
    render(<MemberLayout />)

    expect(captured.props?.profilePath).toBe('/me/profile')
    expect(screen.getByText('Espace membre')).toBeInTheDocument()
    // L'Outlet (contenu de page) est bien rendu dans le shell.
    expect(screen.getByTestId('outlet')).toBeInTheDocument()
  })

  it('D9 : pageTitle résolu depuis getStaticTitle (pathname /me → « Mon agenda »)', () => {
    mockLocation.pathname = '/me'
    render(<MemberLayout />)
    expect(captured.props?.pageTitle).toBe('Mon agenda')
  })

  it('D9 : fallback « Mon espace » quand getStaticTitle ne match pas', () => {
    mockLocation.pathname = '/me/ailleurs'
    render(<MemberLayout />)
    expect(captured.props?.pageTitle).toBe('Mon espace')
  })

  it('route événement : pageTitle=null (le nom événement est le <h1> du sticky header)', () => {
    mockLocation.pathname = '/me/events/evt-1'
    render(<MemberLayout />)
    expect(captured.props?.pageTitle).toBeNull()
  })

  it('FR86 : mention « Heures de … » à côté du titre de Mon agenda et de Mes heures seulement', () => {
    for (const pathname of ['/me', '/me/heures']) {
      mockLocation.pathname = pathname
      const { unmount } = render(<MemberLayout />)
      expect((captured.props?.pageTitleAside as { type?: unknown } | undefined)?.type).toBe(OrgHoursNote)
      unmount()
    }

    mockLocation.pathname = '/me/profile'
    render(<MemberLayout />)
    expect(captured.props?.pageTitleAside).toBeUndefined()
  })

  it('en-têtes (D5) : Mes heures = sélecteur d’exercice puis « Déclarer des heures » en dernier ; Mon agenda = « Déclarer des heures » seul', () => {
    const actionsOf = (pathname: string) => {
      mockLocation.pathname = pathname
      const layout = render(<MemberLayout />)
      const actions = render(<div data-testid="actions">{captured.props?.pageActions as ReactNode}</div>)
      const children = [...actions.getByTestId('actions').children].map((child) => child.getAttribute('data-testid') ?? child.textContent)
      layout.unmount()
      actions.unmount()
      return children
    }
    expect(actionsOf('/me/heures')).toEqual(['exercise-select', 'Déclarer des heures'])
    expect(actionsOf('/me')).toEqual(['Déclarer des heures'])

    // Le bouton ouvre la déclaration, sans préremplissage ; l'hôte du formulaire enveloppe la page.
    render(<>{captured.props?.pageActions as ReactNode}</>)
    fireEvent.click(screen.getByRole('button', { name: 'Déclarer des heures' }))
    expect(openHourEntryForm).toHaveBeenCalledWith()
    mockLocation.pathname = '/me/events/u1'
    render(<MemberLayout />)
    expect(captured.props?.pageActions).toBeUndefined()
    expect(within(screen.getByTestId('hour-entry-host')).getByTestId('outlet')).toBeInTheDocument()
  })

  it('D11 guard : !isAuthenticated → Navigate vers /login?next=<encoded pathname> (shell non rendu)', () => {
    mockAuth.isAuthenticated = false
    mockAuth.isLoading = false
    // Lien profond membre : la destination doit être préservée dans `next`.
    mockLocation.pathname = '/me/events/u1'
    render(<MemberLayout />)

    const nav = screen.getByTestId('navigate')
    expect(nav).toHaveAttribute('data-to', '/login?next=%2Fme%2Fevents%2Fu1')
    expect(screen.queryByTestId('appshell')).toBeNull()
    expect(captured.props).toBeNull()
  })

  it('D11 guard : isLoading → shell + skeleton (pas d\'écran blanc, pas de redirect au boot)', () => {
    mockAuth.isAuthenticated = false
    mockAuth.isLoading = true
    render(<MemberLayout />)

    // Chrome du shell rendu (pas d'écran blanc) pendant la réhydratation auth ...
    expect(screen.getByTestId('appshell')).toBeInTheDocument()
    expect(screen.getByText('Espace membre')).toBeInTheDocument()
    // ... contenu en skeleton, donc PAS l'Outlet de page ...
    expect(screen.queryByTestId('outlet')).toBeNull()
    // ... et SANS redirection prématurée vers /login tant que l'auth charge.
    expect(screen.queryByTestId('navigate')).toBeNull()
  })

  // AD-9 — session glissante : décidée par le rôle, au montage et au retour sur l'onglet,
  // quand moins de la moitié de la session reste. Seuil lu dans loginTime / sessionTTL.
  describe('renouvellement glissant de la session membre', () => {
    const now = () => Math.floor(Date.now() / 1000)
    const sessionElapsed = (elapsed: number, ttl = 2_592_000) => {
      localStorage.setItem('loginTime', String(now() - elapsed))
      localStorage.setItem('sessionTTL', String(ttl))
    }
    const setVisibility = (state: DocumentVisibilityState) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
    }

    beforeEach(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    })

    it('membre, plus de la moitié écoulée ⇒ renouvelle une fois au montage', () => {
      mockAuth.user = { role: 'user' }
      sessionElapsed(16 * 86400)
      render(<MemberLayout />)
      expect(mockAuth.refreshSession).toHaveBeenCalledTimes(1)
    })

    it('membre sans loginTime ni sessionTTL ⇒ renouvelle (session considérée épuisée)', () => {
      mockAuth.user = { role: 'user' }
      render(<MemberLayout />)
      expect(mockAuth.refreshSession).toHaveBeenCalledTimes(1)
    })

    it('membre, moins de la moitié écoulée ⇒ aucun appel', () => {
      mockAuth.user = { role: 'user' }
      sessionElapsed(14 * 86400)
      render(<MemberLayout />)
      expect(mockAuth.refreshSession).not.toHaveBeenCalled()
    })

    it('administrateur sur /me, session presque finie ⇒ jamais renouvelé', () => {
      mockAuth.user = { role: 'admin' }
      sessionElapsed(7000, 7200)
      render(<MemberLayout />)
      setVisibility('visible')
      expect(mockAuth.refreshSession).not.toHaveBeenCalled()
    })

    it('retour sur l’onglet : renouvelle si le seuil est franchi entre-temps, rien quand l’onglet se masque', () => {
      mockAuth.user = { role: 'user' }
      sessionElapsed(86400)
      render(<MemberLayout />)
      expect(mockAuth.refreshSession).not.toHaveBeenCalled()

      sessionElapsed(20 * 86400)
      setVisibility('hidden')
      expect(mockAuth.refreshSession).not.toHaveBeenCalled()
      setVisibility('visible')
      expect(mockAuth.refreshSession).toHaveBeenCalledTimes(1)
    })

    it('échec du renouvellement (réseau) ⇒ rien à l’écran, l’espace membre reste affiché', async () => {
      mockAuth.user = { role: 'user' }
      mockAuth.refreshSession.mockRejectedValue(new Error('Network Error'))
      sessionElapsed(20 * 86400)
      render(<MemberLayout />)
      await act(async () => {})
      expect(screen.getByTestId('outlet')).toBeInTheDocument()
      expect(screen.queryByTestId('navigate')).not.toBeInTheDocument()
    })

    it('ne laisse plus d’écouteur après démontage', () => {
      mockAuth.user = { role: 'user' }
      sessionElapsed(86400)
      const { unmount } = render(<StrictMode><MemberLayout /></StrictMode>)
      unmount()
      sessionElapsed(20 * 86400)
      setVisibility('visible')
      expect(mockAuth.refreshSession).not.toHaveBeenCalled()
    })
  })
})
