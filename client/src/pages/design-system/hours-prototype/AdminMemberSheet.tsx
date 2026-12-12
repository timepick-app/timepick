import { useState } from 'react'
import { ArrowLeft, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Typography } from '@/components/ui/typography'
import { formatMinutes } from '@/lib/formatMinutes'
import { orgToday } from '@/lib/orgTime'
import { DeclarationForm } from './DeclarationForm'
import {
  durationMinutes,
  endsNextDay,
  entriesForMember,
  eventName,
  fmtDay,
  inExercise,
  memberName,
  traceText,
  typeName,
  type Declaration,
  type Exercise,
} from './model'
import { useHoursStore } from './store'
import { HourTypeDot } from '@/components/hours/HourTypeDot'

type View =
  | { kind: 'list' }
  | { kind: 'form'; editing: Declaration | null }
  | { kind: 'delete'; declaration: Declaration }

const SHEET_CLASS = 'flex w-full flex-col gap-6 sm:max-w-lg'

interface AdminMemberSheetProps {
  memberId: string | null
  exercise: Exercise
  onClose: () => void
}

/**
 * Panneau d'un membre : la liste de ses heures, que le formulaire ou la
 * confirmation de suppression REMPLACENT dans le même Sheet (jamais un Dialog
 * par-dessus).
 */
export function AdminMemberSheet({
  memberId,
  exercise,
  onClose,
}: AdminMemberSheetProps) {
  return (
    <Sheet open={memberId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className={SHEET_CLASS}>
        {memberId && (
          <SheetBody key={memberId} memberId={memberId} exercise={exercise} />
        )}
      </SheetContent>
    </Sheet>
  )
}

function SheetBody({
  memberId,
  exercise,
}: {
  memberId: string
  exercise: Exercise
}) {
  const { state, deleteDeclaration } = useHoursStore()
  const [view, setView] = useState<View>({ kind: 'list' })
  const member = state.members.find((m) => m.id === memberId)!
  const multiType = state.types.length >= 2
  const back = () => setView({ kind: 'list' })

  if (view.kind === 'form') {
    return (
      <>
        <SheetHeader>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-3 w-fit"
            onClick={back}
          >
            <ArrowLeft aria-hidden="true" />
            Retour
          </Button>
          <SheetTitle>
            {view.editing ? 'Modifier la déclaration' : 'Ajouter des heures'}
          </SheetTitle>
          <SheetDescription>
            Heures de {memberName(member)}. Elles comptent dès leur
            enregistrement.
          </SheetDescription>
        </SheetHeader>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          <DeclarationForm
            container="sheet"
            idPrefix="admin-decl"
            actor="admin"
            memberId={memberId}
            editing={view.editing}
            onDone={back}
            onCancel={back}
            onDelete={(declaration) => setView({ kind: 'delete', declaration })}
          />
        </div>
      </>
    )
  }

  if (view.kind === 'delete') {
    const d = view.declaration
    return (
      <>
        <SheetHeader>
          <SheetTitle>Supprimer cette déclaration ?</SheetTitle>
          <SheetDescription>
            {formatMinutes(durationMinutes(d.start, d.end))}
            {multiType ? ` de ${typeName(state, d.typeId)}` : ''} du{' '}
            {fmtDay(d.day, 'd MMMM')} seront retirées des heures de{' '}
            {memberName(member)}.
          </SheetDescription>
        </SheetHeader>
        <SheetFooter className="max-sm:[&>button]:flex-1">
          <Button variant="outline" onClick={back}>
            Annuler
          </Button>
          <Button
            variant="outline-destructive"
            onClick={() => {
              deleteDeclaration(d.id)
              toast.success('Déclaration supprimée.')
              back()
            }}
          >
            Supprimer
          </Button>
        </SheetFooter>
      </>
    )
  }

  const entries = entriesForMember(state, memberId)
    .filter(
      (e) =>
        inExercise(e.day, exercise) &&
        (e.kind === 'declaration' || e.day < orgToday()),
    )
    .sort(
      (a, b) => b.day.localeCompare(a.day) || b.start.localeCompare(a.start),
    )

  return (
    <>
      <SheetHeader>
        <SheetTitle>Heures de {memberName(member)}</SheetTitle>
        <SheetDescription>{exercise.name}</SheetDescription>
      </SheetHeader>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        {entries.length === 0 ? (
          <Typography variant="body" color="muted">
            Aucune heure sur cet exercice.
          </Typography>
        ) : (
          <ul>
            {entries.map((entry, index) => {
              const declaration = entry.declaration
              const title = eventName(state, entry.eventId)
              const trace = declaration ? traceText(declaration, 'admin') : null
              return (
                <li key={`${entry.kind}-${entry.id}`}>
                  {index > 0 && <Separator />}
                  <div className="flex items-start justify-between gap-2 py-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <span className="text-sm font-medium">
                          {fmtDay(entry.day, 'EEE d MMM yyyy')}
                        </span>
                        <span className="text-sm tabular-nums">
                          {entry.start}–{entry.end}
                          {endsNextDay(entry.start, entry.end) &&
                            ' (lendemain)'}
                        </span>
                        <span className="text-sm tabular-nums text-muted-foreground">
                          {entry.absent
                            ? '—'
                            : formatMinutes(
                                durationMinutes(entry.start, entry.end),
                              )}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={entry.kind === 'slot' ? 'info' : 'default'}
                          appearance="soft"
                        >
                          {entry.kind === 'slot' ? 'Créneau' : 'Déclaration'}
                        </Badge>
                        {multiType && (
                          <span className="inline-flex items-center gap-1.5 text-sm">
                            {(() => {
                              const type = state.types.find((t) => t.id === entry.typeId)
                              return type && (
                                <>
                                  <HourTypeDot type={type} types={state.types} decorative />
                                  {type.name}
                                </>
                              )
                            })()}
                          </span>
                        )}
                        {entry.absent && (
                          <Badge variant="error" appearance="soft">
                            Absent
                          </Badge>
                        )}
                        {title && <span className="text-sm">{title}</span>}
                      </div>
                      {entry.comment && (
                        <p className="text-xs text-muted-foreground">
                          {entry.comment}
                        </p>
                      )}
                      {trace && (
                        <p className="text-xs text-muted-foreground">{trace}</p>
                      )}
                    </div>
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
                            onSelect={() =>
                              setView({ kind: 'form', editing: declaration })
                            }
                          >
                            <Pencil aria-hidden="true" />
                            Modifier
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onSelect={() =>
                              setView({ kind: 'delete', declaration })
                            }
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
        )}
      </div>
      <SheetFooter className="max-sm:[&>button]:flex-1">
        <Button onClick={() => setView({ kind: 'form', editing: null })}>
          Ajouter des heures
        </Button>
      </SheetFooter>
    </>
  )
}
