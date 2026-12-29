import type { ReactNode, Ref } from 'react'
import { fr } from 'date-fns/locale'
import { Ticket } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Typography } from '@/components/ui/typography'
import { useUser } from '@/hooks/useUsers'
import { formatFullName } from '@/lib/formatFullName'
import { getInitials } from '@/lib/getInitials'
import { formatOrgInstant } from '@/lib/orgTime'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { isMultiDaySlot, formatSlotRangeCompact } from '@/lib/utils'
import type { User } from '@/types/user'
import { SheetPanel } from './SheetShell'

interface UserProfileProps {
  /** Membre tel que connu à l'ouverture : affiché en attendant sa fiche complète. */
  user: User
  /** La fiche s'affiche après un enregistrement : elle le confirme. */
  justSaved: boolean
  /** Reçoit le membre tel qu'affiché. */
  onEdit: (user: User) => void
  onClose: () => void
  editRef: Ref<HTMLButtonElement>
}

/** Une information du membre ; absente, elle le dit au lieu de disparaître. */
function Field({ label, empty = 'Non renseigné', children }: { label: string; empty?: string; children?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
        {children ? <span className="font-medium">{children}</span> : <span className="text-muted-foreground">{empty}</span>}
      </dd>
    </div>
  )
}

/** Fiche d'un membre en lecture, dans le panneau `UserModal` : informations et réservations. */
export function UserProfile({ user: known, justSaved, onEdit, onClose, editRef }: UserProfileProps) {
  const { data, error, refetch, isFetching } = useUser(known.id)
  const user = data ?? known
  const bookings = data?.bookings

  return (
    <SheetPanel
      header={
        <SheetHeader className="shrink-0 flex-row items-center gap-4 space-y-0 px-6 py-4 pr-12 text-left">
          <Avatar className="h-14 w-14" aria-hidden="true">
            <AvatarFallback className="bg-primary text-lg text-primary-foreground">
              {getInitials(user.firstName ?? '', user.lastName)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 space-y-1">
            <SheetTitle className="[overflow-wrap:anywhere]">
              {formatFullName(user.firstName, user.lastName) || 'Sans nom'}
            </SheetTitle>
            <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{user.email}</p>
            <Badge variant={user.role === 'admin' ? 'default' : 'success'} size="sm">
              {user.role === 'admin' ? 'Administrateur' : 'Membre'}
            </Badge>
          </div>
        </SheetHeader>
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Fermer
          </Button>
          {/* Le focus arrive ici après un enregistrement : la description l'annonce. */}
          <Button ref={editRef} onClick={() => onEdit(user)} aria-describedby={justSaved ? 'user-saved' : undefined}>
            Modifier
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        {justSaved && (
          <Banner variant="success" density="compact" role="status">
            <BannerDescription id="user-saved">Modifications enregistrées.</BannerDescription>
          </Banner>
        )}
        <dl className="grid grid-cols-2 gap-4 text-sm">
          <div className="col-span-2">
            <Field label="Groupes" empty="Aucun groupe">
              {user.groups?.map((group) => group.name).join(', ')}
            </Field>
          </div>
          <Field label="Téléphone">{user.phone}</Field>
          <Field label="Inscrit le">{formatOrgInstant(user.createdAt, 'dd MMMM yyyy', { locale: fr })}</Field>
          <div className="col-span-2">
            <Field label="Profession">{user.profession}</Field>
          </div>
          <div className="col-span-2">
            <Field label="Informations">{user.informations}</Field>
          </div>
        </dl>

        <section>
          <h3 className="mb-3 text-sm font-medium">Réservations{bookings && ` (${bookings.length})`}</h3>
          {!bookings ? (
            error ? (
              <Banner variant="destructive">
                <BannerDescription className="space-y-3">
                  <p>{userFacingErrorMessage(error, 'Le chargement des réservations a échoué. Réessayez.')}</p>
                  <Button variant="outline" className="text-foreground" onClick={() => refetch()} disabled={isFetching}>
                    Réessayer
                  </Button>
                </BannerDescription>
              </Banner>
            ) : (
              <Typography variant="body-sm" color="muted">
                Chargement…
              </Typography>
            )
          ) : bookings.length > 0 ? (
            <div className="space-y-2">
              {bookings.map(booking => {
                const isMulti = isMultiDaySlot(booking.startTime, booking.endTime)
                return (
                  <div key={booking.id} className="flex items-center justify-between gap-2 py-2 px-3 bg-muted rounded-md">
                    <Link
                      to={`/admin/events/${booking.eventId}/edit`}
                      title={booking.eventName}
                      aria-label={booking.eventName}
                      className="min-w-0 flex-1 truncate text-sm font-medium text-foreground hover:underline"
                    >
                      {booking.eventName}
                    </Link>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {isMulti
                        ? formatSlotRangeCompact(booking.startTime, booking.endTime)
                        : `${formatOrgInstant(booking.startTime, 'EEE d MMM', { locale: fr })} · ${formatSlotRangeCompact(booking.startTime, booking.endTime)}`}
                    </span>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border bg-muted/50 px-4 py-6 text-center">
              <Ticket className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
              <Typography variant="body-sm" color="muted" className="mt-1">
                Aucune réservation
              </Typography>
            </div>
          )}
        </section>
      </div>
    </SheetPanel>
  )
}
