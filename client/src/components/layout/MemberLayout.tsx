import { useEffect } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { CalendarClock, Clock } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { isSessionPastHalf } from '@/hooks/useSessionTimeout'
import { useMyEvents } from '@/hooks/useMyEvents'
import { useBrandName } from '@/hooks/useBrandName'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { getStaticTitle, isMemberEventRoute } from '@/config/pageTitle'
import { EventSkeleton } from '@/components/EventSkeleton'
import type { MemberEvent } from '@/types/member'
import { AppShell } from './AppShell'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { MemberExerciseSelect } from '@/components/hours/MemberExerciseSelect'
import { HourEntryFormProvider, useHourEntryForm } from '@/components/hours/HourEntryFormProvider'
import { Button } from '@/components/ui/button'
import type { NavEntry, NavLinkItem, NavSection } from './SidebarContent'

/**
 * nullSafeAsc / nullSafeDesc — tri `startDate` null-safe (nulls last, D7).
 * Un événement sans créneau actif a `startDate = null` (isUpcoming=false →
 * « Passés »). Sans ce garde, `a.startDate.localeCompare` lèverait sur null.
 */
const nullSafeAsc = (a: string | null, b: string | null): number => {
  if (a === null) return 1
  if (b === null) return -1
  return a.localeCompare(b)
}
const nullSafeDesc = (a: string | null, b: string | null): number => {
  if (a === null) return 1
  if (b === null) return -1
  return b.localeCompare(a)
}

/**
 * Construit les items de la sidebar membre (D7) :
 *  - « Mon agenda » (NavItem, exact, `/me`) puis « Mes heures » (`/me/heures`) — toujours présents.
 *  - Section « À venir » (non-repliable, startDate ASC nulls last) — omise si vide.
 *  - Section « Passés » (repliable, defaultOpen=false, startDate DESC nulls last) — omise si vide.
 *
 * Sections omises si vides → AC4 (0 event = « Mon agenda » et « Mes heures » seuls, pas d'en-têtes orphelins).
 */
function buildMemberItems(events: MemberEvent[]): NavEntry[] {
  const toLink = (e: MemberEvent): NavLinkItem => ({
    id: `me-evt-${e.uuid}`,
    label: e.name,
    href: `/me/events/${e.uuid}`,
  })

  const upcoming = events
    .filter((e) => e.isUpcoming)
    .sort((a, b) => nullSafeAsc(a.startDate, b.startDate))
  const past = events
    .filter((e) => !e.isUpcoming)
    .sort((a, b) => nullSafeDesc(a.startDate, b.startDate))

  const items: NavEntry[] = [
    { id: 'me-agenda', label: 'Mon agenda', href: '/me', icon: CalendarClock, exact: true },
    { id: 'me-hours', label: 'Mes heures', href: '/me/heures', icon: Clock },
  ]
  if (upcoming.length) {
    const upcomingSection: NavSection = {
      id: 'me-upcoming',
      label: 'À venir',
      collapsible: false,
      links: upcoming.map(toLink),
    }
    items.push(upcomingSection)
  }
  if (past.length) {
    const pastSection: NavSection = {
      id: 'me-past',
      label: 'Passés',
      collapsible: true,
      defaultOpen: false,
      links: past.map(toLink),
    }
    items.push(pastSection)
  }
  return items
}

/**
 * Dernière action des en-têtes de Mon agenda et de Mes heures (D5, R2). Principale
 * sur Mes heures ; secondaire (`outline`) sur Mon agenda, où l'on vient d'abord
 * voir ses créneaux.
 */
function DeclareHoursButton({ variant }: { variant?: 'outline' }) {
  const { open } = useHourEntryForm()
  // Repère du focus après la suppression d'une heure dont la ligne disparaît (HourEntryFormProvider).
  return (
    <Button data-hour-entry-declare variant={variant} onClick={() => open()}>
      Déclarer des heures
    </Button>
  )
}

/**
 * MemberLayout — layout-route React Router (élément `<Route element>` + `<Outlet/>`)
 * consommant `AppShell` (D1). La sidebar persiste à travers la navigation `/me/*`
 * (seul `<Outlet/>` swap) — meilleur UX que le pattern wrapper-per-page et évite
 * le refetch/re-mount de la sidebar à chaque nav (D1).
 *
 * Garde défensif minimal (D11) : `isLoading → null`, `!isAuthenticated → /login`.
 * Le routage complet (destination post-login, magic-link landing,
 * 301 /events/:uuid) = Story 1.4, hors scope. Contrairement à l'admin,
 * MemberLayout ne branche PAS `useSessionTimeout` : aucun avertissement
 * d'expiration côté membre. Un 401 (session expirée) déclenche une
 * déconnexion + redirection vers `/login?reason=session_expired` via l'intercepteur
 * axios (`@/services/api`) ; plus de bannière in-app côté membre.
 *
 * Session glissante (AD-9) : au montage et au retour sur l'onglet, un MEMBRE dont
 * moins de la moitié de la session reste la renouvelle sans bruit. Décidé par le
 * rôle, jamais par la route : un administrateur qui visite `/me` garde sa session
 * administrateur. Échec réseau ⇒ rien ; 401 ⇒ déconnexion (dans `refreshSession`).
 */
export function MemberLayout() {
  const { isAuthenticated, isLoading, user, refreshSession } = useAuth()
  const isMember = user?.role === 'user'

  useEffect(() => {
    if (!isMember) return
    const renewIfPastHalf = () => {
      if (document.visibilityState !== 'visible' || !isSessionPastHalf()) return
      refreshSession().catch((error: unknown) => {
        if (import.meta.env.DEV) console.warn('[MemberLayout] renouvellement de session non abouti', error)
      })
    }
    renewIfPastHalf()
    document.addEventListener('visibilitychange', renewIfPastHalf)
    return () => document.removeEventListener('visibilitychange', renewIfPastHalf)
  }, [isMember, refreshSession])

  const { pathname } = useLocation()
  // Hook appelé avant tout retour (règle des hooks). Le cache React Query est au
  // provider : pas de refetch par nav (staleTime 5 min). `events ?? []` gère le
  // pending gracieusement (sidebar = « Mon agenda » seul puis se peuple, D7/PIège #8).
  const { data: events } = useMyEvents()
  const brandName = useBrandName()
  // Page d'événement : elle pose le nom de l'événement, à ne pas écraser.
  useDocumentTitle({ skipAuto: isMemberEventRoute(pathname) })

  // En-tête de la sidebar membre — hoisté pour réutilisation par la branche
  // isLoading (skeleton) et le rendu authentifié.
  const header = (
    <div className="p-6 border-b">
      <h1 className="line-clamp-3 break-words text-xl font-bold">{brandName}</h1>
      <p className="text-sm text-muted-foreground">Espace membre</p>
    </div>
  )

  // Chrome membre + skeleton au lieu d'un écran blanc pendant la
  // réhydratation auth (montage uniquement) → supprime le flash blanc de
  // cold load / hard refresh.
  if (isLoading) {
    return (
      <AppShell header={header} profilePath="/me/profile" shell="member">
        <EventSkeleton />
      </AppShell>
    )
  }
  if (!isAuthenticated) return <Navigate to={`/login?next=${encodeURIComponent(pathname)}`} replace />

  const items = buildMemberItems(events ?? [])
  // Route événement membre : le nom de l'événement est rendu en <h1> par
  // MemberEventStickyHeader → on supprime le pageTitle générique « Événement »
  // d'AppShell (desktop h1 + mobile div) pour éviter le double <h1>.
  const pageTitle = isMemberEventRoute(pathname)
    ? null
    : (getStaticTitle(pathname) ?? 'Mon espace')

  return (
    // Hôte du formulaire de déclaration : en-têtes, pages et page d'événement l'ouvrent.
    <HourEntryFormProvider>
      <AppShell
        items={items}
        header={header}
        pageTitle={pageTitle}
        // Mon agenda et Mes heures (FR86) : mention « Heures de … » à côté du titre.
        pageTitleAside={pathname === '/me' || pathname === '/me/heures' ? <OrgHoursNote /> : undefined}
        // En-tête (D5) : « Déclarer des heures » sur Mon agenda ; sur Mes heures, après le
        // sélecteur d'exercice (choix dans l'URL), en dernier enfant (R2).
        pageActions={
          pathname === '/me' ? (
            <DeclareHoursButton variant="outline" />
          ) : pathname === '/me/heures' ? (
            <>
              <MemberExerciseSelect id="hours-exercise" className="min-w-0 max-sm:!basis-full sm:w-[320px]" />
              <DeclareHoursButton />
            </>
          ) : undefined
        }
        profilePath="/me/profile"
        shell="member"
      >
        <Outlet />
      </AppShell>
    </HourEntryFormProvider>
  )
}
