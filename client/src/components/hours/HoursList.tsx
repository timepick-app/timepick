import { Fragment, useId, useRef } from 'react'
import { Link } from 'react-router-dom'
import { fr } from 'date-fns/locale'
import { Ban, Check, Copy, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import type { AdminHoursItem, HourType, MyHoursItem } from '@timepick/shared'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import { Typography } from '@/components/ui/typography'
import { formatMinutes } from '@/lib/formatMinutes'
import { hasSeveralHourTypes, hourEntryReviewText, hourEntryTrace, hoursItemTitle } from '@/lib/hourTypes'
import { formatOrgDay, formatOrgInstant, formatOrgTime, orgDayOf, type OrgDay } from '@/lib/orgTime'
import { formatSlotRangeCompact } from '@/lib/utils'
import { HourEntryStatusBadge } from './HourEntryStatusBadge'
import { HourTypeDot } from './HourTypeDot'

type HoursListItem = MyHoursItem | AdminHoursItem
type EntryOf<T extends HoursListItem> = Extract<T, { source: 'entry' }>

/**
 * Actions d'une heure déclarée (menu de sa ligne) : duplication côté membre,
 * refus côté admin, validation par un administrateur (chacun absent s'il ne changerait rien).
 */
interface HourEntryActions<E> {
  onValidate?: (item: E) => void
  onReject?: (item: E) => void
  onEdit: (item: E) => void
  onDuplicate?: (item: E) => void
  onDelete: (item: E) => void
}

interface HoursListProps<T extends HoursListItem> extends HourEntryActions<EntryOf<T>> {
  hourTypes: readonly HourType[]
  /** Lignes à afficher, du plus récent au plus ancien (ordre de `GET /api/me/hours`). */
  items: readonly T[]
  /**
   * `admin` (panneau du membre, spécification § 7.6) : créneau lié à
   * l'événement admin, auteur nommé dans la trace. Même mise en page des deux
   * côtés.
   */
  audience?: 'member' | 'admin'
  /** La carte ne contient que des déclarations d'un même statut et le dit en titre : lignes sans badge d'origine ni de statut. */
  statusInTitle?: boolean
}

/**
 * Menu « ⋯ » d'une heure déclarée (D6) : Valider (administrateur), Refuser (admin), Modifier, Dupliquer pour une autre
 * date, Supprimer. L'action se joue une fois le menu refermé et le focus
 * rendu à son bouton : le formulaire ou la confirmation le lui rendront à
 * leur tour (spécification § 9).
 */
function EntryMenu<E extends EntryOf<HoursListItem>>({ item, onValidate, onReject, onEdit, onDuplicate, onDelete }: HourEntryActions<E> & { item: E }) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const action = useRef<(() => void) | null>(null)
  const label = `Actions de la déclaration du ${formatOrgInstant(item.startTime, 'd MMMM', { locale: fr })}, ${formatOrgTime(item.startTime)}–${formatOrgTime(item.endTime)}`
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={triggerRef} variant="ghost" size="icon-sm" aria-label={label} data-hour-entry-actions={item.id}>
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const run = action.current
          action.current = null
          if (!run) return
          event.preventDefault()
          triggerRef.current?.focus()
          run()
        }}
      >
        {onValidate && item.status !== 'validated' && (
          <DropdownMenuItem onSelect={() => (action.current = () => onValidate(item))}>
            <Check aria-hidden="true" />
            Valider
          </DropdownMenuItem>
        )}
        {onReject && item.status !== 'rejected' && (
          <DropdownMenuItem onSelect={() => (action.current = () => onReject(item))}>
            <Ban aria-hidden="true" />
            Refuser…
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => (action.current = () => onEdit(item))}>
          <Pencil aria-hidden="true" />
          Modifier
        </DropdownMenuItem>
        {onDuplicate && (
          <DropdownMenuItem onSelect={() => (action.current = () => onDuplicate(item))}>
            <Copy aria-hidden="true" />
            Dupliquer pour une autre date
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onSelect={() => (action.current = () => onDelete(item))}
        >
          <Trash2 aria-hidden="true" />
          Supprimer
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Liste d'heures (spécification § 7.2 ; panneau du membre côté admin, § 7.6) :
 * groupée par jour de l'organisation, du plus récent au plus ancien. Même mise
 * en page côté membre et côté admin, quelle que soit la largeur. Chaque ligne :
 * horaire et titre (un créneau mène à la page de son événement) sur une
 * première ligne de 32 px, alignée sur la durée et le menu « ⋯ » ; puis
 * l'origine (« Créneau » ou « Déclaration »), le type en badge à partir de deux
 * types, « Absent », « En attente » ou « Refusée » (une heure validée n'a pas de
 * statut affiché) ; commentaire tronqué sous l'événement, ou titre entier sans événement ; motif d'un refus en entier ; trace de la dernière écriture
 * puis de la dernière décision (sans nom côté membre, auteur nommé côté admin).
 */
export function HoursList<T extends HoursListItem>({ hourTypes, items, audience = 'member', statusInTitle = false, ...actions }: HoursListProps<T>) {
  // Deux listes d'un même écran peuvent montrer le même jour.
  const listId = useId()
  if (items.length === 0) {
    return (
      <Typography variant="body" color="muted" className="py-6 text-center">
        Aucune heure ne correspond à ces filtres.
      </Typography>
    )
  }

  const multiType = hasSeveralHourTypes(hourTypes)
  const days = new Map<OrgDay, T[]>()
  for (const item of items) {
    const day = orgDayOf(item.startTime)
    const group = days.get(day)
    if (group) group.push(item)
    else days.set(day, [item])
  }

  return (
    <div>
      {[...days].map(([day, dayItems], dayIndex) => (
        <Fragment key={day}>
          {dayIndex > 0 && <Separator />}
          <section className="py-3 last:pb-0 last:[&_li:last-child]:pb-0" aria-labelledby={`${listId}-${day}`}>
            <h3 id={`${listId}-${day}`} className="mb-1 text-sm font-semibold first-letter:uppercase">
              {formatOrgDay(day, 'EEEE d MMMM yyyy', { locale: fr })}
            </h3>
            <ul>
              {dayItems.map((item) => {
                const type = multiType ? hourTypes.find((t) => t.id === item.hourTypeId) : undefined
                const typeBadge = type && <HourTypeDot type={type} types={hourTypes} shape="badge" />
                const absent = item.source === 'booking' && item.isAbsent
                const trace = item.source === 'entry' ? hourEntryTrace(item) : null
                const review = item.source === 'entry' ? hourEntryReviewText(item) : null
                const title = hoursItemTitle(item)
                return (
                  <li key={`${item.source}-${item.id}`} className="flex items-start gap-3 py-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      {/* Première ligne haute de 32 px : son centre est celui de la durée et du menu « ⋯ ». */}
                      <div className="flex min-h-8 flex-wrap items-center gap-x-3">
                        <span className="shrink-0 text-sm tabular-nums">{formatSlotRangeCompact(item.startTime, item.endTime)}</span>
                        {item.source === 'booking' ? (
                          <Link
                            to={audience === 'admin' ? `/admin/events/${item.eventId}/edit` : `/me/events/${item.eventId}`}
                            className="min-w-0 text-sm font-medium underline underline-offset-4 hover:decoration-2"
                          >
                            {title}
                          </Link>
                        ) : (
                          title && <span className="min-w-0 whitespace-pre-line text-sm font-medium [overflow-wrap:anywhere]">{title}</span>
                        )}
                      </div>
                      {statusInTitle ? (
                        typeBadge && <div>{typeBadge}</div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          {item.source === 'entry' ? (
                            <Badge variant="default" appearance="soft">
                              Déclaration
                            </Badge>
                          ) : (
                            <Badge variant="info" appearance="soft">
                              Créneau
                            </Badge>
                          )}
                          {typeBadge}
                          {absent && (
                            <Badge variant="error" appearance="soft">
                              Absent
                            </Badge>
                          )}
                          {item.source === 'entry' && item.status !== 'validated' && <HourEntryStatusBadge status={item.status} />}
                        </div>
                      )}
                      {/* Sans événement, le commentaire est déjà le titre. */}
                      {item.source === 'entry' && item.eventName !== null && item.comment && (
                        <p className="truncate text-xs text-muted-foreground">{item.comment}</p>
                      )}
                      {item.source === 'entry' && item.rejectionReason && (
                        <p className="whitespace-pre-line text-xs [overflow-wrap:anywhere]">
                          {item.status === 'rejected' ? 'Motif du refus' : 'Motif du refus précédent'} : {item.rejectionReason}
                        </p>
                      )}
                      {[trace, review].map(
                        (line) =>
                          line && (
                            <Typography key={line} variant="body-xs" color="muted">
                              {line}
                            </Typography>
                          ),
                      )}
                    </div>
                    <span className="flex h-8 shrink-0 items-center text-sm tabular-nums">
                      {absent ? '—' : formatMinutes(item.durationMinutes)}
                    </span>
                    <div className="flex size-8 shrink-0 items-center justify-center">
                      {item.source === 'entry' && <EntryMenu item={item as EntryOf<T>} {...actions} />}
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        </Fragment>
      ))}
    </div>
  )
}
