import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import { Info } from 'lucide-react'
import { formatOrgInstant } from '@/lib/orgTime'
import { fr } from 'date-fns/locale'
import { useAuth } from '@/hooks/useAuth'
import { useMyEvents } from '@/hooks/useMyEvents'
import { useMyProfile } from '@/hooks/useMyProfile'
import { useMySlots } from '@/hooks/useMySlots'
import { useMyAvailableSlots } from '@/hooks/useMyAvailableSlots'
import { formatSlotRange } from '@/lib/utils'
import type { MySlotBooking } from '@/types/member'
import { HoursTotals } from '@/components/hours/HoursTotals'
import { MemberExerciseSelect } from '@/components/hours/MemberExerciseSelect'
import { exercisePeriod, useMemberHours } from '@/hooks/useMyHours'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Typography } from '@/components/ui/typography'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'

/** « Fête du village · Buvette » : la description distingue deux créneaux d'un même événement. */
function SlotLabel({ slot }: { slot: Pick<MySlotBooking, 'eventName' | 'description'> }) {
  const description = slot.description?.trim()
  return (
    <span className="line-clamp-2 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
      {slot.eventName}
      {description && ` · ${description}`}
    </span>
  )
}

/**
 * Liste des créneaux à venir. Un créneau annulé porte le badge « Annulé ».
 * Sous la largeur utile, l'événement passe à la ligne plutôt que d'être
 * réduit à quelques lettres.
 */
function BookingList({ bookings }: { bookings: MySlotBooking[] }) {
  return (
    <ul>
      {bookings.map((b, i) => (
        <Fragment key={b.slotUuid}>
          {i > 0 && <Separator />}
          <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className="w-16 shrink-0 text-sm font-medium">
              {formatOrgInstant(b.startTime, 'd MMM', { locale: fr })}
            </span>
            <span className="text-sm tabular-nums text-foreground">{formatSlotRange(b.startTime, b.endTime)}</span>
            <span className="flex min-w-0 flex-1 basis-40 items-center gap-2">
              <SlotLabel slot={b} />
              {b.status === 'cancelled' && (
                <Badge variant="error" className="shrink-0">
                  Annulé
                </Badge>
              )}
            </span>
          </li>
        </Fragment>
      ))}
    </ul>
  )
}

/**
 * Espace membre vide : le compte n'est invité à aucun événement publié. Un
 * administrateur y arrive par « Espace membre » même sans invitation ; le
 * bandeau lui dit comment voir l'espace comme ses membres.
 */
function NoEventsBanner({ isAdmin }: { isAdmin: boolean }) {
  return (
    <Banner variant="info" role="status">
      <Info aria-hidden="true" />
      <BannerDescription>
        {isAdmin ? (
          <>
            Vous n'êtes invité à aucun événement publié{'\u00a0'}: votre espace membre reste vide. Pour le voir comme
            vos membres, ajoutez-vous aux invités d'un événement publié depuis{' '}
            <Link to="/admin/events" className="font-medium underline underline-offset-4">
              Événements
            </Link>{' '}
            (onglet Invités).
          </>
        ) : (
          "Vous n'êtes invité à aucun événement publié pour le moment. Vos événements apparaîtront ici dès qu'un administrateur vous y aura invité."
        )}
      </BannerDescription>
    </Banner>
  )
}

/**
 * MemberAgendaPage — corps de la route `/me` (index membre connecté).
 *
 * Le `<h1>` « Mon agenda » est rendu par `AppShell` via `pageTitle` — NE PAS
 * l'ajouter ici. Page lecture seule.
 *
 * Trois cartes : prochains créneaux, « Mes heures » (totaux par type de
 * l'exercice choisi, `GET /api/me/hours`, même `HoursTotals` que Mes heures,
 * lien vers le détail : FR96, FR72 amendé) et créneaux disponibles. Le choix
 * d'exercice vit dans l'URL (`?exerciseId=`). Sans aucun événement publié
 * ouvert au compte, un bandeau explique pourquoi l'espace est vide.
 */
export function MemberAgendaPage() {
  const { user } = useAuth()
  // Même requête (et même cache) que la barre latérale de MemberLayout.
  const { data: events } = useMyEvents()
  const groups = useMyProfile().data?.groups ?? []
  const slotsQuery = useMySlots()
  const hours = useMemberHours({ redirectGone: true })
  const { data: availableSlots, isLoading: availLoading, isError: availError } = useMyAvailableSlots()

  const upcoming = slotsQuery.data?.upcoming ?? []
  const available = availableSlots ?? []

  return (
    <div className="space-y-6">
      {groups.length > 0 && (
        <Typography variant="body-sm" color="muted">
          {groups.length > 1 ? 'Vos groupes' : 'Votre groupe'}{'\u00a0'}:{' '}
          <span className="font-medium text-foreground [overflow-wrap:anywhere]">
            {groups.map((group) => group.name).join(', ')}
          </span>
        </Typography>
      )}
      {events?.length === 0 && <NoEventsBanner isAdmin={user?.role === 'admin'} />}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Card 1 — pleine largeur desktop */}
        <Card className="md:col-span-3">
          <CardHeader>
            <CardTitle as="h2">Mes prochains créneaux</CardTitle>
            <CardDescription>Tous événements confondus, triés par date</CardDescription>
          </CardHeader>
          <CardContent>
            {slotsQuery.isPending ? (
              <div className="space-y-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : slotsQuery.isError ? (
              <Typography variant="body" color="muted">
                Impossible de charger vos créneaux. Réessayez plus tard.
              </Typography>
            ) : upcoming.length === 0 ? (
              <Typography variant="body" color="muted">
                Aucun créneau à venir.
              </Typography>
            ) : (
              <BookingList bookings={upcoming} />
            )}
          </CardContent>
        </Card>

        {/* Card 2 — 1/3 desktop */}
        <Card>
          <CardHeader>
            <CardTitle as="h2">Mes heures</CardTitle>
            <CardDescription>
              Créneaux terminés et heures déclarées{hours.data?.validationRequired && ' validées'}, absences exclues
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <MemberExerciseSelect id="agenda-exercise" showLabel />
            {hours.isError ? (
              <Typography variant="body" color="muted">
                Impossible de charger vos heures. Réessayez plus tard.
              </Typography>
            ) : hours.isLoading || !hours.data ? (
              <Skeleton className="h-16 w-24" />
            ) : (
              <div className="space-y-4">
                <HoursTotals hourTypes={hours.data.hourTypes} totals={hours.data.totals} pending={hours.data.pendingTotals} size="lg" />
                {/* Période toujours sous les chiffres : c'est elle qui dit ce qu'ils couvrent. */}
                <Typography variant="body-sm" color="muted" className="tabular-nums">
                  {exercisePeriod(hours.data.exercise)}
                </Typography>
              </div>
            )}
            <Button asChild variant="link" className="px-0">
              <Link to="/me/heures">Voir le détail</Link>
            </Button>
          </CardContent>
        </Card>

        {/* Card 3 — 2/3 desktop */}
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle as="h2">Prochainement sans réservation</CardTitle>
            <CardDescription>Créneaux libres dans vos événements</CardDescription>
          </CardHeader>
          <CardContent>
            {availLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : availError ? (
              <Typography variant="body" color="muted">
                Impossible de charger vos créneaux disponibles. Réessayez plus tard.
              </Typography>
            ) : available.length === 0 ? (
              <Typography variant="body" color="muted">
                Aucun créneau disponible pour le moment.
              </Typography>
            ) : (
              <ul>
                {available.map((s, i) => (
                  <Fragment key={s.slotUuid}>
                    {i > 0 && <Separator />}
                    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                      <span className="text-sm font-medium w-16 shrink-0">
                        {formatOrgInstant(s.startTime, 'd MMM', { locale: fr })}
                      </span>
                      <span className="text-sm tabular-nums text-foreground">
                        {formatSlotRange(s.startTime, s.endTime)}
                      </span>
                      <span className="flex min-w-0 flex-1 basis-56 items-center justify-between gap-2">
                        <SlotLabel slot={s} />
                        <Badge variant="info" appearance="soft" className="shrink-0 whitespace-nowrap">
                          {s.availableSpots > 1 ? `${s.availableSpots} places restantes` : '1 place restante'}
                        </Badge>
                      </span>
                    </li>
                  </Fragment>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

      </div>
    </div>
  )
}
