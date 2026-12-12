import {
  CalendarClock,
  CalendarDays,
  Clock,
  RotateCcw,
  Settings,
} from 'lucide-react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AppShell } from '@/components/layout/AppShell'
import type { NavEntry } from '@/components/layout/SidebarContent'
import { orgToday } from '@/lib/orgTime'
import { DeclarationFormProvider } from './DeclarationFormHost'
import { BASE, CURRENT_MEMBER_ID, ADMIN_NAME, memberName } from './model'
import { useHoursStore } from './store'

function memberItems(
  upcoming: { id: string; name: string }[],
  past: { id: string; name: string }[],
): NavEntry[] {
  const link = (e: { id: string; name: string }) => ({
    id: `nav-evt-${e.id}`,
    label: e.name,
    href: `${BASE}/me/events/${e.id}`,
  })
  return [
    {
      id: 'nav-agenda',
      label: 'Mon agenda',
      href: `${BASE}/me`,
      icon: CalendarClock,
      exact: true,
    },
    {
      id: 'nav-hours',
      label: 'Mes heures',
      href: `${BASE}/me/heures`,
      icon: Clock,
    },
    {
      id: 'nav-upcoming',
      label: 'À venir',
      collapsible: false,
      links: upcoming.map(link),
    },
    {
      id: 'nav-past',
      label: 'Passés',
      collapsible: true,
      defaultOpen: false,
      links: past.map(link),
    },
  ]
}

const adminItems: NavEntry[] = [
  {
    id: 'nav-events',
    label: 'Événements',
    href: `${BASE}/admin/events`,
    icon: CalendarDays,
  },
  {
    id: 'nav-hours',
    label: 'Heures',
    href: `${BASE}/admin/heures`,
    icon: Clock,
  },
  {
    id: 'nav-settings',
    label: 'Paramètres',
    href: `${BASE}/admin/settings`,
    icon: Settings,
  },
]

/**
 * Coque de la maquette : vrai `AppShell` (sans `NavUser`, dépendant de la
 * session) et barre de contrôle collée en bas, hors chrome applicatif.
 */
export function PrototypeLayout() {
  const { state, serverFails, setServerFails, load } = useHoursStore()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const isAdmin = pathname.startsWith(`${BASE}/admin`)
  const today = orgToday()
  const member = state.members.find((m) => m.id === CURRENT_MEMBER_ID)!

  const upcoming = state.events.filter(
    (e) => e.endsOn >= today && e.invitedIds.includes(CURRENT_MEMBER_ID),
  )
  const past = state.events.filter(
    (e) => e.endsOn < today && e.invitedIds.includes(CURRENT_MEMBER_ID),
  )

  const header = (
    <div className="border-b p-6">
      <p className="text-xl font-bold">TimePick</p>
      <p className="text-sm text-muted-foreground">
        {isAdmin ? 'Administration' : 'Espace membre'}
      </p>
    </div>
  )
  const footer = (
    <div className="border-t p-3">
      <p className="text-sm font-medium">
        {isAdmin ? ADMIN_NAME : memberName(member)}
      </p>
      <p className="text-xs text-muted-foreground">
        {isAdmin ? 'Administrateur' : 'Membre'}
      </p>
    </div>
  )

  return (
    <DeclarationFormProvider>
      {/* La barre du bas (h-14) fait partie de la hauteur de la fenêtre : ni défilement parasite, ni document rallongé. */}
      <div className="[&>div]:min-h-[calc(100vh-3.5rem)] [&_aside]:h-[calc(100vh-3.5rem)]">
        <AppShell
          items={isAdmin ? adminItems : memberItems(upcoming, past)}
          header={header}
          footer={footer}
        >
          <Outlet />
        </AppShell>
      </div>
      <div
        role="region"
        aria-label="Commandes de la maquette"
        className="sticky bottom-0 z-40 flex h-14 items-center gap-x-4 overflow-x-auto border-t bg-card px-4 [&>*]:shrink-0"
      >
        <Badge variant="warning" appearance="soft">
          Maquette — données fictives
        </Badge>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Espace</span>
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={isAdmin ? 'admin' : 'member'}
            onValueChange={(value) => {
              if (value === 'member') navigate(`${BASE}/me`)
              else if (value === 'admin') navigate(`${BASE}/admin/heures`)
            }}
            aria-label="Espace"
          >
            <ToggleGroupItem value="member">Membre</ToggleGroupItem>
            <ToggleGroupItem value="admin">Admin</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Types d'heures</span>
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={state.types.length === 1 ? '1' : '2'}
            onValueChange={(value) => {
              if (value) load(value === '1' ? 1 : 2)
            }}
            aria-label="Nombre de types d'heures"
          >
            <ToggleGroupItem value="1">1</ToggleGroupItem>
            <ToggleGroupItem value="2">2</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Enregistrement</span>
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={serverFails ? 'fail' : 'ok'}
            onValueChange={(value) => {
              if (value) setServerFails(value === 'fail')
            }}
            aria-label="Réponse du serveur simulé"
          >
            <ToggleGroupItem value="ok">Réussit</ToggleGroupItem>
            <ToggleGroupItem value="fail">Échoue</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="sm:ml-auto"
          onClick={() => load(state.types.length === 1 ? 1 : 2)}
        >
          <RotateCcw aria-hidden="true" />
          Réinitialiser
        </Button>
      </div>
    </DeclarationFormProvider>
  )
}
