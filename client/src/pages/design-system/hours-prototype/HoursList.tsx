import { Fragment } from 'react'
import { Copy, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import { Typography } from '@/components/ui/typography'
import { formatMinutes } from '@/lib/formatMinutes'
import type { OrgDay } from '@/lib/orgTime'
import {
  BASE,
  durationMinutes,
  endsNextDay,
  eventName,
  fmtDay,
  traceText,
  type Declaration,
  type HourEntry,
  type ProtoState,
} from './model'
import { HourTypeDot } from '@/components/hours/HourTypeDot'

interface HoursListProps {
  state: ProtoState
  entries: HourEntry[]
  onEdit: (declaration: Declaration) => void
  onDuplicate: (declaration: Declaration) => void
  onDelete: (declaration: Declaration) => void
}

/** Liste de Mes heures : ordre chronologique inverse, groupée par jour. */
export function HoursList({
  state,
  entries,
  onEdit,
  onDuplicate,
  onDelete,
}: HoursListProps) {
  const multiType = state.types.length >= 2
  const sorted = [...entries].sort(
    (a, b) => b.day.localeCompare(a.day) || b.start.localeCompare(a.start),
  )
  const days = [...new Set(sorted.map((e) => e.day))] as OrgDay[]

  if (sorted.length === 0) {
    return (
      <Typography variant="body" color="muted" className="py-6 text-center">
        Aucune heure ne correspond à ces filtres.
      </Typography>
    )
  }

  return (
    <div>
      {days.map((day, dayIndex) => (
        <Fragment key={day}>
          {dayIndex > 0 && <Separator />}
          <section className="py-3" aria-labelledby={`hp-day-${day}`}>
            <h3
              id={`hp-day-${day}`}
              className="mb-1 text-sm font-semibold first-letter:uppercase"
            >
              {fmtDay(day, 'EEEE d MMMM yyyy')}
            </h3>
            <ul>
              {sorted
                .filter((e) => e.day === day)
                .map((entry) => {
                  const declaration = entry.declaration
                  const title =
                    eventName(state, entry.eventId) ?? 'Heure déclarée'
                  const trace = declaration
                    ? traceText(declaration, 'member')
                    : null
                  return (
                    <li
                      key={`${entry.kind}-${entry.id}`}
                      className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2"
                    >
                      <span className="w-full shrink-0 text-sm tabular-nums sm:w-36">
                        {entry.start} → {entry.end}
                        {endsNextDay(entry.start, entry.end) && (
                          <span className="block text-xs text-muted-foreground">
                            le lendemain
                          </span>
                        )}
                      </span>
                      <div className="min-w-0 flex-1 basis-48 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {entry.kind === 'slot' && entry.eventId ? (
                            <Link
                              to={`${BASE}/me/events/${entry.eventId}`}
                              className="text-sm font-medium underline-offset-4 hover:underline"
                            >
                              {title}
                            </Link>
                          ) : (
                            <span className="text-sm font-medium">{title}</span>
                          )}
                          {declaration && (
                            <Badge variant="default" appearance="soft">
                              Déclaration
                            </Badge>
                          )}
                          {multiType && <span className="inline-flex items-center gap-1.5 text-sm">
                            {(() => {
                              const type = state.types.find((t) => t.id === entry.typeId)
                              return type && (
                                <>
                                  <HourTypeDot type={type} types={state.types} decorative />
                                  {type.name}
                                </>
                              )
                            })()}
                          </span>}
                          {entry.absent && (
                            <Badge variant="error" appearance="soft">
                              Absent
                            </Badge>
                          )}
                        </div>
                        {entry.comment && (
                          <p className="truncate text-xs text-muted-foreground">
                            {entry.comment}
                          </p>
                        )}
                        {trace && (
                          <p className="text-xs text-muted-foreground">
                            {trace}
                          </p>
                        )}
                      </div>
                      <span className="text-sm tabular-nums">
                        {entry.absent
                          ? '—'
                          : formatMinutes(
                              durationMinutes(entry.start, entry.end),
                            )}
                      </span>
                      <div className="flex size-8 shrink-0 items-center justify-center">
                        {declaration && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Actions de la déclaration du ${fmtDay(entry.day, 'd MMMM')}, ${entry.start}–${entry.end}`}
                              >
                                <MoreHorizontal aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onSelect={() => onEdit(declaration)}
                              >
                                <Pencil aria-hidden="true" />
                                Modifier
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => onDuplicate(declaration)}
                              >
                                <Copy aria-hidden="true" />
                                Dupliquer pour une autre date
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onSelect={() => onDelete(declaration)}
                              >
                                <Trash2 aria-hidden="true" />
                                Supprimer
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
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
