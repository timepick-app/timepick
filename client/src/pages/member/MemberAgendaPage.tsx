import { Fragment, useEffect, useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Info } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import type { AxiosError } from 'axios'
import { formatOrgInstant } from '@/lib/orgTime'
import { fr } from 'date-fns/locale'
import { ERROR_CODES } from '@timepick/shared'
import { useAuth } from '@/hooks/useAuth'
import { useMyEvents } from '@/hooks/useMyEvents'
import { useMySlots } from '@/hooks/useMySlots'
import { useMyAvailableSlots } from '@/hooks/useMyAvailableSlots'
import { MY_EXERCISES_KEY, useMyExercises } from '@/hooks/useExercises'
import { formatIsoDay } from '@/lib/datetime'
import { formatMinutes } from '@/lib/formatMinutes'
import { formatSlotRange } from '@/lib/utils'
import type { MySlotBooking } from '@/types/member'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Typography } from '@/components/ui/typography'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'

const EXERCISE_PARAM = 'exerciseId'
/** Valeur du sélecteur pour « Depuis le début » (aucune référence) ; jamais un UUID. */
const ALL_TIME = 'all-time'

/** L'exercice demandé n'existe pas (supprimé, ou lien périmé). */
function isExerciseNotFound(error: unknown): boolean {
  const response = (error as AxiosError<{ code?: string }> | null)?.response
  return response?.status === 404 && response.data?.code === ERROR_CODES.EXERCISE_NOT_FOUND
}

/**
 * Liste de créneaux réservés. Statut affiché en badge : « Annulé » si le
 * créneau a été annulé, « Absent » si un administrateur a marqué le membre
 * absent (statut calculé par le serveur, sans auteur). Sous la largeur utile,
 * l'événement passe à la ligne plutôt que d'être réduit à quelques lettres.
 */
function BookingList({ bookings, withYear = false }: { bookings: MySlotBooking[]; withYear?: boolean }) {
  return (
    <ul>
      {bookings.map((b, i) => (
        <Fragment key={b.slotUuid}>
          {i > 0 && <Separator />}
          <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className={withYear ? 'w-24 shrink-0 text-sm font-medium' : 'w-16 shrink-0 text-sm font-medium'}>
              {formatOrgInstant(b.startTime, withYear ? 'dd MMM yyyy' : 'dd MMM', { locale: fr })}
            </span>
            <span className="text-sm tabular-nums text-foreground">{formatSlotRange(b.startTime, b.endTime)}</span>
            <span className="flex min-w-0 flex-1 basis-40 items-center gap-2">
              <span className="truncate text-sm text-muted-foreground">{b.eventName}</span>
              {b.status === 'cancelled' && (
                <Badge variant="error" className="shrink-0">
                  Annulé
                </Badge>
              )}
              {b.status === 'absent' && (
                <Badge variant="error" appearance="soft" className="shrink-0">
                  Absent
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
 * l'ajouter ici. Page lecture seule : pas de logique d'annulation inline ;
 * cette action nécessite une confirmation et sera traitée dans une story dédiée.
 *
 * Quatre cartes : prochains créneaux, heures réalisées, créneaux disponibles,
 * créneaux passés (20 au plus, sans pagination). Les heures réalisées se
 * lisent par exercice (FR72) : le serveur résout l'exercice (AD-9) — sans
 * choix, la référence ; sans référence, le total depuis le début. Le choix du
 * membre vit dans l'URL (`?exerciseId=`). Une absence porte la mention
 * « Absent » et n'entre pas dans le total (FR73). Sans aucun événement publié
 * ouvert au compte, un bandeau explique pourquoi l'espace est vide.
 *
 * États : les listes lisent `upcoming`/`past` avec un repli `[]` ; le total
 * affiche un squelette tant que la lecture de l'exercice demandé n'a pas
 * répondu (`isPending`, `isPlaceholderData` au changement d'exercice, retour
 * à la référence après un 404), puis le total ou un message d'échec.
 */
export function MemberAgendaPage() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  // Même requête (et même cache) que la barre latérale de MemberLayout.
  const { data: events } = useMyEvents()
  const [searchParams, setSearchParams] = useSearchParams()
  // `||` et non `??` : `?exerciseId=` vide vaut absent (le serveur résout la référence).
  const requestedId = searchParams.get(EXERCISE_PARAM) || undefined

  const slotsQuery = useMySlots(requestedId)
  const exercisesQuery = useMyExercises()
  const { data: availableSlots, isLoading: availLoading, isError: availError } = useMyAvailableSlots()

  // Exercice demandé introuvable (supprimé depuis, ou lien périmé) : retour à
  // la résolution par défaut plutôt qu'une page en erreur ; la liste des
  // exercices est relue pour que le sélecteur ne le propose plus.
  const exerciseGone = requestedId !== undefined && isExerciseNotFound(slotsQuery.error)
  useEffect(() => {
    if (!exerciseGone) return
    void queryClient.invalidateQueries({ queryKey: MY_EXERCISES_KEY })
    setSearchParams(
      (params) => {
        params.delete(EXERCISE_PARAM)
        return params
      },
      { replace: true },
    )
  }, [exerciseGone, queryClient, setSearchParams])

  const exercises = useMemo(() => exercisesQuery.data ?? [], [exercisesQuery.data])
  const hasReference = exercises.some((item) => item.isReference)

  const slotsLoading = slotsQuery.isPending || exerciseGone
  const slotsError = slotsQuery.isError && !exerciseGone
  // Pendant un changement d'exercice, les listes gardent les données
  // précédentes (identiques) ; le total, lui, ne doit pas afficher l'ancien.
  const totalLoading = slotsLoading || slotsQuery.isPlaceholderData
  const upcoming = slotsQuery.data?.upcoming ?? []
  const past = slotsQuery.data?.past ?? []
  const available = availableSlots ?? []

  const resolved = totalLoading || !slotsQuery.data ? undefined : slotsQuery.data.exercise
  // Valeur du sélecteur : l'exercice résolu par le serveur, ou la demande en
  // cours de chargement. Seule une valeur présente dans la liste a un libellé.
  const wanted = resolved === undefined ? requestedId : (resolved?.id ?? ALL_TIME)
  const selectedValue =
    wanted === ALL_TIME
      ? hasReference
        ? ''
        : ALL_TIME
      : (exercises.find((item) => item.id === wanted)?.id ?? '')

  const selectExercise = (value: string) => {
    setSearchParams(
      (params) => {
        if (value === ALL_TIME) params.delete(EXERCISE_PARAM)
        else params.set(EXERCISE_PARAM, value)
        return params
      },
      { replace: true },
    )
  }

  const totalRealized = slotsQuery.data?.totalRealized
  // Période du total, toujours sous le chiffre : c'est elle qui dit ce que le
  // total couvre, quel que soit l'état du sélecteur (liste en chargement, ou
  // lue à un autre moment que le total).
  const period = resolved
    ? `Du ${formatIsoDay(resolved.startsOn)} au ${formatIsoDay(resolved.endsOn)}`
    : 'Depuis le début'

  return (
    <div className="space-y-6">
      {events?.length === 0 && <NoEventsBanner isAdmin={user?.role === 'admin'} />}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Card 1 — pleine largeur desktop */}
        <Card className="md:col-span-3">
          <CardHeader>
            <CardTitle as="h2">Mes prochains créneaux</CardTitle>
            <CardDescription>Tous événements confondus, triés par date</CardDescription>
          </CardHeader>
          <CardContent>
            {slotsLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : slotsError ? (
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
            <CardTitle as="h2">Heures réalisées</CardTitle>
            <CardDescription>Créneaux terminés, absences exclues</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {exercises.length > 0 && (
              <div className="space-y-2">
                <Label htmlFor="agenda-exercise">Exercice</Label>
                <Select value={selectedValue} onValueChange={selectExercise}>
                  <SelectTrigger id="agenda-exercise" className="w-full">
                    <SelectValue placeholder="Choisir un exercice" />
                  </SelectTrigger>
                  <SelectContent>
                    {!hasReference && <SelectItem value={ALL_TIME}>Depuis le début</SelectItem>}
                    {exercises.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.isReference ? `${item.name} (référence)` : item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {totalLoading ? (
              <Skeleton className="h-16 w-24" />
            ) : slotsError || !totalRealized ? (
              <Typography variant="body" color="muted">
                Impossible de charger les heures réalisées. Réessayez plus tard.
              </Typography>
            ) : (
              <div>
                <div className="text-4xl font-semibold tabular-nums">{formatMinutes(totalRealized.minutes)}</div>
                <Typography variant="body-sm" color="muted" className="mt-1 tabular-nums">
                  {period}
                </Typography>
              </div>
            )}
            <Typography variant="body-sm" color="muted">
              Un créneau futur réservé n'est pas compté, ni un créneau où vous avez été marqué absent.
            </Typography>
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
                    <li className="flex items-center gap-3 py-2">
                      <span className="text-sm font-medium w-16 shrink-0">
                        {formatOrgInstant(s.startTime, 'dd MMM', { locale: fr })}
                      </span>
                      <span className="text-sm tabular-nums text-foreground">
                        {formatSlotRange(s.startTime, s.endTime)}
                      </span>
                      <span className="text-sm text-muted-foreground flex-1 truncate">
                        {s.eventName}
                      </span>
                      <Badge variant="info" appearance="soft">{s.availableSpots} place(s) restante(s)</Badge>
                    </li>
                  </Fragment>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Card 4 — pleine largeur desktop */}
        <Card className="md:col-span-3">
          <CardHeader>
            <CardTitle as="h2">Mes créneaux passés</CardTitle>
            <CardDescription>
              Vos 20 derniers créneaux au plus, du plus récent au plus ancien, tous exercices confondus. Un créneau
              marqué « Absent » ne compte pas dans vos heures réalisées.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {slotsLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : slotsError ? (
              <Typography variant="body" color="muted">
                Impossible de charger vos créneaux passés. Réessayez plus tard.
              </Typography>
            ) : past.length === 0 ? (
              <Typography variant="body" color="muted">
                Aucun créneau passé.
              </Typography>
            ) : (
              <BookingList bookings={past} withYear />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
