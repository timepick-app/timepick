import { useEffect } from 'react'
import { CalendarClock, Clock } from 'lucide-react'
import type { EventCalendarHeaderContext } from '@/components/public'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useCompactMode } from '@/hooks/useCompactMode'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { MemberReservationsPopover } from './MemberReservationsPopover'

/**
 * Props du header sticky membre — contexte transmis par
 * `EventCalendarContent.renderHeader` (nom, période, réservations de
 * l'événement), plus l'ouverture de la déclaration d'heures (story 29.6).
 */
export interface MemberEventStickyHeaderProps extends EventCalendarHeaderContext {
  /** « Déclarer des heures », événement et type préremplis (FR97). */
  onDeclareHours: () => void
}

/**
 * MemberEventStickyHeader — barre de contexte sticky pour la vue événement
 * membre (`/me/events/:uuid`).
 *
 * `{nom de l'événement} · {période}` (période masquée sous `sm`, comme la
 * maquette : sur téléphone, le nom passe avant) puis deux actions : « Déclarer des
 * heures » (story 29.6) et le badge « Mes réservations » (Story 1.6, Popover
 * desktop / Sheet mobile avec annulation inline). Si `periodFormatted` est
 * `null` (aucun créneau actif), seul le nom s'affiche.
 *
 * Responsive par dégradation au débordement (dérogation D6) : `useCompactMode`
 * mesure un gabarit invisible de la barre en tenue complète (nom, période et
 * libellés à leur largeur naturelle) ; si elle ne tient pas, les actions
 * passent sous le nom. « Mes réservations » garde toujours son libellé ; sur
 * téléphone, où les deux ne tiennent pas, « Déclarer des heures » se réduit à
 * son icône (libellé en `sr-only`).
 *
 * **Aucun avatar / menu utilisateur** (AC2, UX-DR2) : l'identité membre est
 * portée par `NavUser` en pied de sidebar.
 *
 * `z-40` : strictement inférieur au header mobile `AppShell` (`z-50`). Les
 * overlays Popover/Sheet portent leur propre `z-50`.
 *
 * Le nom est rendu dans un `<h1>` : sur la route événement, `MemberLayout`
 * passe `pageTitle={null}` à `AppShell`, pas de double `<h1>`.
 */
export function MemberEventStickyHeader({
  eventName,
  periodFormatted,
  eventReservations,
  onCancelReservation,
  cancellingSlotId,
  onDeclareHours,
}: MemberEventStickyHeaderProps) {
  const { ref, compact, recalibrate } = useCompactMode<HTMLDivElement>({ contentSelector: '[data-measure]' })
  // Le gabarit change de largeur avec le palier `sm` (période, taille du nom) :
  // remesurer à ce passage, comme quand le nom, la période ou le compteur changent.
  const aboveSm = useMediaQuery('(min-width: 640px)')
  useEffect(recalibrate, [eventName, periodFormatted, eventReservations.length, aboveSm, recalibrate])

  const period = periodFormatted && (
    <span className="hidden shrink-0 whitespace-nowrap text-sm text-muted-foreground sm:inline">{periodFormatted}</span>
  )

  return (
    <header className="sticky top-0 z-40 bg-background border-b py-2">
      <div ref={ref} className="relative max-w-7xl mx-auto overflow-hidden [contain:inline-size]">
        {/* Gabarit de mesure, toujours en tenue complète (nom, période, libellés) :
            invisible, inerte, hors de l'arbre d'accessibilité. Mesurer la barre
            elle-même fausserait la largeur naturelle quand elle est réduite. */}
        <div data-measure aria-hidden="true" inert className="invisible absolute left-0 top-0 inline-flex w-max items-center gap-2">
          <span className="text-sm sm:text-base font-semibold">{eventName}</span>
          {period && <span className="hidden sm:inline">·</span>}
          {period}
          <span className="flex items-center gap-2 pl-2">
            <Button type="button" variant="outline" size="sm" tabIndex={-1}>
              <Clock /> Déclarer des heures
            </Button>
            <Button type="button" variant="outline" size="sm" tabIndex={-1}>
              <CalendarClock /> Mes réservations
              <Badge variant="info" size="sm">{eventReservations.length}</Badge>
            </Button>
          </span>
        </div>
        <div className={cn('flex min-w-0 gap-2', compact ? 'flex-col' : 'items-center')}>
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="min-w-0 truncate text-sm sm:text-base font-semibold text-foreground">{eventName}</h1>
            {periodFormatted && (
              <>
                <span className="hidden sm:inline text-muted-foreground" aria-hidden="true">·</span>
                <span data-testid="event-period" className="hidden shrink-0 text-sm text-muted-foreground whitespace-nowrap sm:inline">
                  {periodFormatted}
                </span>
              </>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2 pl-2" data-testid="member-reservations-slot">
            <Button type="button" variant="outline" size="sm" onClick={onDeclareHours}>
              <Clock aria-hidden="true" />
              <span className={compact ? 'max-sm:sr-only' : undefined}>Déclarer des heures</span>
            </Button>
            <MemberReservationsPopover
              eventName={eventName}
              eventReservations={eventReservations}
              onCancelReservation={onCancelReservation}
              cancellingSlotId={cancellingSlotId}
            />
          </div>
        </div>
      </div>
    </header>
  )
}
