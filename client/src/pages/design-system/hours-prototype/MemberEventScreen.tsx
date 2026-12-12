import { useLayoutEffect, useRef, useState } from 'react'
import { CalendarClock, Clock } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Typography } from '@/components/ui/typography'
import { useDeclarationForm } from './DeclarationFormHost'
import { BASE, CURRENT_MEMBER_ID, eventPeriod, fmtDay, typeName } from './model'
import { useHoursStore } from './store'

/**
 * En-tête collant de la page d'événement : « Déclarer des heures » se réduit à
 * l'icône par dégradation au débordement (le nom d'événement est tronqué ⇒ icône
 * seule), jamais par un seuil fixe.
 */
function StickyHeader({
  name,
  period,
  count,
  onDeclare,
}: {
  name: string
  period: string
  count: number
  onDeclare: () => void
}) {
  const rowRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const [iconOnly, setIconOnly] = useState(false)

  useLayoutEffect(() => {
    const row = rowRef.current
    if (!row) return
    // À chaque changement de largeur : on retente le libellé complet, puis on
    // ne garde que l'icône si le nom d'événement doit être tronqué.
    const observer = new ResizeObserver(() => {
      setIconOnly(false)
      requestAnimationFrame(() => {
        const title = titleRef.current
        if (title && title.scrollWidth > title.clientWidth) setIconOnly(true)
      })
    })
    observer.observe(row)
    return () => observer.disconnect()
  }, [])

  return (
    <header className="sticky top-0 z-40 border-b bg-background py-2">
      <div
        ref={rowRef}
        className="mx-auto flex min-w-0 max-w-7xl items-center gap-2"
      >
        <h1
          ref={titleRef}
          className="min-w-0 truncate text-sm font-semibold text-foreground sm:text-base"
        >
          {name}
        </h1>
        <span
          className="hidden shrink-0 text-muted-foreground sm:inline"
          aria-hidden="true"
        >
          ·
        </span>
        <span className="hidden shrink-0 whitespace-nowrap text-xs text-muted-foreground sm:inline sm:text-sm">
          {period}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size={iconOnly ? 'icon-sm' : 'sm'}
            aria-label={iconOnly ? 'Déclarer des heures' : undefined}
            onClick={onDeclare}
          >
            <Clock aria-hidden="true" />
            {!iconOnly && 'Déclarer des heures'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Mes réservations, ${count} créneaux réservés`}
          >
            <CalendarClock aria-hidden="true" />
            Mes réservations
            <Badge variant="info" size="sm">
              {count}
            </Badge>
          </Button>
        </div>
      </div>
    </header>
  )
}

/** Page d'un événement membre (`/me/events/:id`) : en-tête réel, corps réduit. */
export function MemberEventScreen() {
  const { id } = useParams<{ id: string }>()
  const { state } = useHoursStore()
  const { openCreate } = useDeclarationForm()
  const event = state.events.find((e) => e.id === id)

  if (!event) {
    return (
      <Typography variant="body" color="muted">
        Événement introuvable.
      </Typography>
    )
  }

  const slots = state.slots.filter((s) => s.eventId === event.id)
  const mine = state.bookings.filter(
    (b) =>
      b.memberId === CURRENT_MEMBER_ID && slots.some((s) => s.id === b.slotId),
  )
  const period = eventPeriod(event).replace(/^du /, '')

  return (
    <div className="-mx-4 -mt-4 lg:-mx-6 lg:-mt-6">
      <div className="px-4 lg:px-6">
        <StickyHeader
          name={event.name}
          period={period}
          count={mine.length}
          onDeclare={() => openCreate({ eventId: event.id })}
        />
        <div className="space-y-6 py-6">
          <Card>
            <CardHeader>
              <CardTitle as="h2">Créneaux</CardTitle>
              <CardDescription>
                Corps de page réduit : seul l'en-tête est à valider.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {state.types.length >= 2 && (
                <Badge variant="default" appearance="soft">
                  {typeName(state, event.typeId)}
                </Badge>
              )}
              <ul className="text-sm">
                {slots.map((slot) => (
                  <li key={slot.id} className="flex gap-3 py-1 tabular-nums">
                    <span className="w-16">{fmtDay(slot.day, 'dd MMM')}</span>
                    <span>
                      {slot.start} → {slot.end}
                    </span>
                  </li>
                ))}
              </ul>
              <Typography variant="body-sm" color="muted">
                Les heures déclarées pour cet événement se consultent dans{' '}
                <Link
                  to={`${BASE}/me/heures`}
                  className="font-medium underline underline-offset-4"
                >
                  Mes heures
                </Link>{' '}
                (filtre Événement).
              </Typography>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
