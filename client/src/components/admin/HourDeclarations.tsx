import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  createColumnHelper,
  functionalUpdate,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
  type Table,
  type VisibilityState,
} from '@tanstack/react-table'
import { fr } from 'date-fns/locale'
import { Check } from 'lucide-react'
import { toast } from 'sonner'
import { ERROR_CODES, type DeclaredHourEntry, type HourEntriesSort, type HourEntryStatus, type HourType } from '@timepick/shared'
import { HourEntryRejectionForm } from '@/components/admin/HourEntryRejectionForm'
import { OfflineValidationBanner } from '@/components/admin/OfflineValidationBanner'
import { MemberHoursSheet, type HoursMember } from '@/components/admin/MemberHoursSheet'
import { HourEntryStatusBadge } from '@/components/hours/HourEntryStatusBadge'
import { HourTypeDot } from '@/components/hours/HourTypeDot'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { Banner, BannerDescription, BannerTitle } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DataTableBulkActions,
  DataTableColumnHeader,
  DataTableContent,
  DataTablePagination,
  DataTableToolbar,
} from '@/components/ui/data-table'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useDebounce } from '@/hooks/useDebounce'
import { useFocusReturn, useRefocusWhenReady } from '@/hooks/useFocusReturn'
import {
  useHourEntries,
  useHourValidationSetting,
  useIsReviewingHours,
  useReadHourEntry,
  useValidateHourEntries,
} from '@/hooks/useHourValidation'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { counted } from '@/lib/counted'
import { formatFullName } from '@/lib/formatFullName'
import { formatMinutes } from '@/lib/formatMinutes'
import {
  HOUR_ENTRY_STATUS_LABELS,
  hasSeveralHourTypes,
  hourEntryRejectionText,
  hourEntryReviewText,
  hourEntryTrace,
  hourSpanText,
  validationFailureText,
} from '@/lib/hourTypes'
import { formatOrgInstant } from '@/lib/orgTime'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { formatSlotRangeCompact } from '@/lib/utils'
import { ofName } from '@/lib/ofName'

const columnHelper = createColumnHelper<DeclaredHourEntry>()

const nameOf = ({ member }: DeclaredHourEntry) => formatFullName(member.firstName, member.lastName)
const memberOf = (entry: DeclaredHourEntry): HoursMember => ({ id: entry.member.id, name: nameOf(entry) })

const openButtonId = (entryId: string) => `open-declaration-${entryId}`

interface RowHandlers {
  onOpenMember: (member: HoursMember) => void
  onOpen: (entry: DeclaredHourEntry) => void
  onValidate: (entry: DeclaredHourEntry) => void
  onReject: (entry: DeclaredHourEntry) => void
  /** Une heure validée peut être refusée (validation activée). */
  validatedRejectable: boolean
  busy: boolean
}

const ROW_LINK_CLASS = 'h-auto min-h-6 whitespace-normal p-0 text-left font-medium'

function MemberButton({ entry, onOpenMember }: { entry: DeclaredHourEntry } & Pick<RowHandlers, 'onOpenMember'>) {
  return (
    <Button
      variant="link"
      size="sm"
      className={ROW_LINK_CLASS}
      aria-label={`Heures ${ofName(nameOf(entry))}`}
      onClick={() => onOpenMember(memberOf(entry))}
    >
      {nameOf(entry)}
    </Button>
  )
}

/** Date, qui ouvre la déclaration (le clic sur la ligne en est le raccourci souris), et horaires. */
function DayAndTimes({ entry, onOpen }: { entry: DeclaredHourEntry } & Pick<RowHandlers, 'onOpen'>) {
  const day = formatOrgInstant(entry.startTime, 'd MMM yyyy', { locale: fr })
  const times = formatSlotRangeCompact(entry.startTime, entry.endTime)
  return (
    <div className="tabular-nums">
      <Button
        id={openButtonId(entry.id)}
        variant="link"
        size="sm"
        className={ROW_LINK_CLASS}
        aria-label={`${day}, ${times} : ouvrir la déclaration ${ofName(nameOf(entry))}`}
        onClick={() => onOpen(entry)}
      >
        {day}
      </Button>
      <div className="text-muted-foreground">{times}</div>
    </div>
  )
}

/** Dernière modification et dernière décision ; d'une heure ajoutée sans décision, son auteur. */
function historyOf(entry: DeclaredHourEntry): Array<string | null | false> {
  // En attente, la dernière écriture est toujours celle du membre : un administrateur valide d'office.
  if (entry.status === 'pending') {
    return [
      entry.lastChange.kind === 'modified' &&
        `Modifiée par le membre le ${formatOrgInstant(entry.lastChange.at, 'd MMMM yyyy', { locale: fr })}`,
    ]
  }
  return [(entry.lastChange.kind === 'modified' || !entry.review) && hourEntryTrace(entry), hourEntryReviewText(entry)]
}

/** Type, statut, événement, commentaire et motif d'un refus, en entier : la décision se prend dessus. */
function Details({ entry, hourTypes, showStatus }: { entry: DeclaredHourEntry; hourTypes: HourType[]; showStatus: boolean }) {
  const type = hasSeveralHourTypes(hourTypes) ? hourTypes.find((t) => t.id === entry.hourTypeId) : undefined
  return (
    <div className="space-y-1 [overflow-wrap:anywhere] empty:hidden">
      {(type || showStatus) && (
        <div className="flex flex-wrap items-center gap-2">
          {type && <HourTypeDot type={type} types={hourTypes} shape="badge" />}
          {showStatus && <HourEntryStatusBadge status={entry.status} />}
        </div>
      )}
      {entry.eventName && <p>{entry.eventName}</p>}
      {entry.comment && <p className="whitespace-pre-line text-xs text-muted-foreground">{entry.comment}</p>}
      {historyOf(entry).map(
        (line) =>
          line && (
            <p key={line} className="text-xs text-muted-foreground">
              {line}
            </p>
          ),
      )}
      {entry.rejectionReason && (
        <p className="whitespace-pre-line text-xs">
          {entry.status === 'rejected' ? 'Motif du refus' : 'Motif du refus précédent'} : {entry.rejectionReason}
        </p>
      )}
    </div>
  )
}

/** Seules décisions qui changent l'heure : ni valider une heure validée, ni refuser une heure refusée. */
function Decision({
  entry,
  onValidate,
  onReject,
  validatedRejectable,
  busy,
}: { entry: DeclaredHourEntry } & Omit<RowHandlers, 'onOpenMember' | 'onOpen'>) {
  const target = `la déclaration ${ofName(nameOf(entry))} du ${hourSpanText(entry)}`
  return (
    <div className="flex gap-2 md:flex-col-reverse xl:flex-row xl:justify-end">
      {(entry.status === 'pending' || (entry.status === 'validated' && validatedRejectable)) && (
        <Button
          variant="outline-destructive"
          size="sm"
          disabled={busy}
          aria-label={`Refuser ${target}`}
          onClick={() => onReject(entry)}
        >
          Refuser
        </Button>
      )}
      {entry.status !== 'validated' && (
        <Button variant="outline" size="sm" disabled={busy} aria-label={`Valider ${target}`} onClick={() => onValidate(entry)}>
          Valider
        </Button>
      )}
    </div>
  )
}

/**
 * Colonnes du tableau. Sous `md`, une seule colonne porte toute la déclaration
 * et ses boutons : rien à déplier, rien hors de l'écran. `status`, jamais
 * affichée, porte le filtre ; le badge n'apparaît que si plusieurs statuts se mêlent.
 */
function buildColumns(
  hourTypes: HourType[],
  narrow: boolean,
  showStatus: boolean,
  handlers: RowHandlers,
): Array<ColumnDef<DeclaredHourEntry, unknown>> {
  const status = columnHelper.accessor('status', { enableHiding: false, enableSorting: false, filterFn: 'arrIncludesSome' })
  const select = columnHelper.display({
    id: 'select',
    header: ({ table }) => (
      <Checkbox
        checked={table.getIsAllPageRowsSelected() || (table.getIsSomePageRowsSelected() && 'indeterminate')}
        onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
        disabled={!table.getRowModel().rows.some((row) => row.getCanSelect())}
        aria-label="Sélectionner les déclarations de la page"
      />
    ),
    cell: ({ row }) =>
      row.getCanSelect() && (
        <Checkbox
          checked={row.getIsSelected()}
          onCheckedChange={(value) => row.toggleSelected(!!value)}
          aria-label={`Sélectionner la déclaration ${ofName(nameOf(row.original))} du ${hourSpanText(row.original)}`}
        />
      ),
    enableHiding: false,
    meta: { className: 'w-10' },
  })
  const member = columnHelper.accessor(nameOf, {
    id: 'member',
    header: ({ column }) => <DataTableColumnHeader column={column} title="Membre" />,
    cell: ({ row: { original: entry } }) =>
      narrow ? (
        <div className="space-y-2">
          <MemberButton entry={entry} onOpenMember={handlers.onOpenMember} />
          <div className="flex items-start justify-between gap-3">
            <DayAndTimes entry={entry} onOpen={handlers.onOpen} />
            <span className="font-medium tabular-nums">{formatMinutes(entry.durationMinutes)}</span>
          </div>
          <Details entry={entry} hourTypes={hourTypes} showStatus={showStatus} />
          <Decision entry={entry} {...handlers} />
        </div>
      ) : (
        <MemberButton entry={entry} onOpenMember={handlers.onOpenMember} />
      ),
    meta: { label: 'Membre' },
    enableHiding: false,
  })
  if (narrow) return [status, select, member] as Array<ColumnDef<DeclaredHourEntry, unknown>>

  return [
    status,
    select,
    member,
    columnHelper.accessor('startTime', {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Date" />,
      cell: ({ row }) => <DayAndTimes entry={row.original} onOpen={handlers.onOpen} />,
      meta: { label: 'Date', className: 'whitespace-nowrap' },
    }),
    columnHelper.accessor('durationMinutes', {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Durée" />,
      cell: ({ getValue }) => <span className="tabular-nums">{formatMinutes(getValue())}</span>,
      meta: { label: 'Durée' },
    }),
    columnHelper.display({
      id: 'details',
      header: 'Détails',
      cell: ({ row }) => <Details entry={row.original} hourTypes={hourTypes} showStatus={showStatus} />,
      meta: { label: 'Détails', className: 'w-full' },
    }),
    columnHelper.display({
      id: 'decision',
      header: () => <span className="sr-only">Décision</span>,
      cell: ({ row }) => <Decision entry={row.original} {...handlers} />,
      enableHiding: false,
    }),
  ] as Array<ColumnDef<DeclaredHourEntry, unknown>>
}

/**
 * Barre de sélection : la sélection ne dépasse jamais la page affichée (et donc
 * la taille de lot du serveur). Une ligne qui quitte la page, ou dont la
 * révision change à la relecture, est désélectionnée : on ne valide que ce
 * qu'on a sous les yeux.
 */
function BulkValidation({
  table,
  busy,
  onValidate,
}: {
  table: Table<DeclaredHourEntry>
  busy: boolean
  onValidate: (entries: DeclaredHourEntry[], onDone: () => void) => void
}) {
  const pageIds = table.getRowModel().rows.map((row) => row.id).join()
  useEffect(() => {
    table.setRowSelection((selection) => {
      const shown = new Set(pageIds.split(','))
      const kept = Object.entries(selection).filter(([id]) => shown.has(id))
      return kept.length === Object.keys(selection).length ? selection : Object.fromEntries(kept)
    })
  }, [table, pageIds])

  return (
    <DataTableBulkActions table={table} entityName="déclaration" feminine>
      <Button
        size="sm"
        disabled={busy}
        onClick={() =>
          onValidate(
            table.getSelectedRowModel().rows.map((row) => row.original),
            () => table.resetRowSelection(),
          )
        }
      >
        <Check aria-hidden="true" />
        {busy ? 'Validation…' : 'Valider la sélection'}
      </Button>
    </DataTableBulkActions>
  )
}

interface Notice {
  title: string
  lines: string[]
  /** Déclaration changée entre-temps, peut-être sortie du filtre : « Voir la déclaration ». */
  changed?: DeclaredHourEntry
  /** Déjà dans l'état demandé : une information, pas un échec. */
  already?: boolean
}

/** Décision sans effet : l'heure nommée était déjà validée ou refusée. */
const alreadyNotice = (entry: DeclaredHourEntry, status: 'validée' | 'refusée'): Notice => ({
  title: `La déclaration ${ofName(nameOf(entry))} est déjà ${status}`,
  lines: [`${hourSpanText(entry)}.`],
  changed: entry,
  already: true,
})

const STATUS_COLUMN = 'status'
const NO_FILTER: ColumnFiltersState = []
const PENDING_ONLY: ColumnFiltersState = [{ id: STATUS_COLUMN, value: ['pending'] satisfies HourEntryStatus[] }]
const SEARCH_DELAY = 300
const ALL_STATUSES = Object.keys(HOUR_ENTRY_STATUS_LABELS) as HourEntryStatus[]
const STATUS_FILTER = {
  columnId: STATUS_COLUMN,
  title: 'Statut',
  options: ALL_STATUSES.map((value) => ({ value, label: HOUR_ENTRY_STATUS_LABELS[value] })),
}

/** Message du tableau vide : ce qui a été cherché, et non « rien » quand un filtre cache des heures. */
function emptyText(statuses: HourEntryStatus[], searching: boolean): string {
  const names = statuses.map((status) => HOUR_ENTRY_STATUS_LABELS[status].toLowerCase()).join(' ou ')
  if (searching) return names ? `Aucune déclaration ${names} pour cette recherche.` : 'Aucune déclaration ne correspond à la recherche.'
  if (!names) return 'Aucune heure déclarée.'
  return names === 'en attente' ? 'Aucune heure à valider.' : `Aucune heure ${names}.`
}

/**
 * Vue « Déclarations » de `/admin/heures` : toutes les heures déclarées, tous
 * exercices et hors exercice, avec la décision sur place, quel que soit le
 * réglage de validation. Ouverte sur celles en attente, les autres statuts
 * servant à revenir sur une décision ; sur tous les statuts si la validation est
 * désactivée, rien ne pouvant attendre. Recherche, filtre, tri et pages : serveur.
 */
export function HourDeclarations({ onOpenMember }: { onOpenMember: (member: HoursMember) => void }) {
  const [search, setSearch] = useState('')
  const setting = useHourValidationSetting()
  const validationDisabled = setting.data?.enabled === false
  // `null` : aucun filtre choisi, le réglage décide.
  const [chosenFilters, setChosenFilters] = useState<ColumnFiltersState | null>(null)
  const columnFilters = chosenFilters ?? (validationDisabled ? NO_FILTER : PENDING_ONLY)
  const [sorting, setSorting] = useState<SortingState>([])
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({ [STATUS_COLUMN]: false })
  const firstPage = () => setPagination((current) => ({ ...current, pageIndex: 0 }))

  const chosen = (columnFilters.find(({ id }) => id === STATUS_COLUMN)?.value ?? []) as HourEntryStatus[]
  // Tout cocher revient à ne rien filtrer.
  const filteredStatuses = chosen.length === ALL_STATUSES.length ? [] : ALL_STATUSES.filter((value) => chosen.includes(value))
  // Effacer la recherche agit tout de suite ; seule la frappe attend.
  const typed = useDebounce(search, SEARCH_DELAY)
  const querySearch = search === '' ? '' : typed.trim()
  // Sans tri choisi : à valider, la plus ancienne d'abord ; sinon la plus récente, seule utile dans un historique.
  const sort = sorting[0] ?? { id: 'startTime', desc: filteredStatuses.join() !== 'pending' }
  const { data, isError, isPlaceholderData } = useHourEntries(
    {
      statuses: filteredStatuses,
      search: querySearch,
      sort: sort.id as HourEntriesSort,
      order: sort.desc ? 'desc' : 'asc',
      page: pagination.pageIndex + 1,
      limit: pagination.pageSize,
    },
    // Le réglage d'abord : sinon le tableau s'ouvrirait filtré, puis changerait.
    !setting.isPending,
  )
  const validatedRejectable = !validationDisabled
  const validate = useValidateHourEntries()
  const reviewing = useIsReviewingHours()
  const readEntry = useReadHourEntry()
  const narrow = useMediaQuery('(max-width: 767.98px)')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [rejecting, setRejecting] = useState<DeclaredHourEntry | null>(null)
  const [opened, setOpened] = useState<DeclaredHourEntry | null>(null)
  const openDeclaration = useCallback((entry: DeclaredHourEntry) => {
    // À la fermeture, le focus revient à la date de la ligne : ni le clic sur la ligne ni Safari ne l'y placent.
    document.getElementById(openButtonId(entry.id))?.focus({ preventScroll: true })
    setOpened(entry)
  }, [])
  const areaRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  // La ligne traitée disparaît avec le bouton cliqué : le focus va au titre de
  // la vue, pas à la ligne suivante, qu'un second Entrée validerait sans la lire.
  const noticeRef = useRef<HTMLDivElement>(null)
  // L'encadré est au-dessus du tableau : depuis le bas d'une page, il s'ouvrirait hors de l'écran.
  useEffect(() => {
    if (notice) noticeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [notice])
  const landing = () => titleRef.current
  const requestRefocus = useRefocusWhenReady(!validate.isPending, areaRef, () => landing()?.focus({ preventScroll: noticeRef.current !== null }))
  const { onCloseAutoFocus } = useFocusReturn(rejecting !== null, landing)

  // Après une suppression ou une décision dans la fenêtre, la ligne ne disparaît
  // qu'à la relecture, parfois après avoir reçu le focus : il irait en haut de page.
  const closedId = useRef<string | null>(null)
  useEffect(() => {
    if (!closedId.current || document.getElementById(openButtonId(closedId.current))) return
    closedId.current = null
    if (document.activeElement === document.body) titleRef.current?.focus()
  }, [data])

  const validateEntries = (targets: DeclaredHourEntry[], onDone?: () => void) => {
    setNotice(null)
    requestRefocus()
    validate.mutate(
      targets.map(({ id, revision }) => ({ id, revision })),
      {
        onSuccess: ({ validated, failures }) => {
          if (validated > 0) {
            toast.success(
              targets.length === 1
                ? `Déclaration ${ofName(nameOf(targets[0]))} validée.`
                : `${counted(validated, 'déclaration validée', 'déclarations validées')}.`,
            )
          }
          const already = failures.filter(({ code }) => code === ERROR_CODES.HOUR_ENTRY_ALREADY_REVIEWED).length
          const missed = failures.length - already
          if (targets.length === 1 && already === 1) setNotice(alreadyNotice(targets[0], 'validée'))
          else if (failures.length > 0) {
            setNotice({
              title:
                missed === 0
                  ? counted(already, 'déclaration était déjà validée', 'déclarations étaient déjà validées')
                  : counted(missed, "déclaration n'a pas été validée", "déclarations n'ont pas été validées"),
              already: missed === 0,
              lines: failures.map((failure) => {
                const entry = targets.find((target) => target.id === failure.id)!
                return validationFailureText(failure, `${nameOf(entry)}, ${hourSpanText(entry)}`)
              }),
              changed:
                targets.length === 1 && failures[0].code === ERROR_CODES.HOUR_ENTRY_CHANGED ? targets[0] : undefined,
            })
          }
          onDone?.()
        },
        onError: (err) =>
          setNotice({
            title: 'La validation a échoué',
            lines: [userFacingErrorMessage(err, "Rien n'est confirmé : vérifiez les déclarations concernées, puis réessayez.")],
          }),
      },
    )
  }

  const hourTypes = data?.hourTypes
  const total = data?.total ?? 0
  const busy = validate.isPending
  const showStatus = filteredStatuses.length !== 1
  const columns = useMemo(
    () =>
      buildColumns(hourTypes ?? [], narrow, showStatus, {
        onOpenMember,
        onOpen: openDeclaration,
        onValidate: (entry) => validateEntries([entry]),
        onReject: (entry) => {
          setNotice(null)
          setRejecting(entry)
        },
        validatedRejectable,
        busy,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `validateEntries` ne lit que des références stables.
    [hourTypes, narrow, showStatus, onOpenMember, validatedRejectable, busy],
  )

  const entries = useMemo(() => data?.entries ?? [], [data])
  const pageCount = Math.max(1, Math.ceil(total / pagination.pageSize))
  const table = useReactTable({
    data: entries,
    columns,
    state: { globalFilter: search, columnFilters, sorting, pagination, rowSelection, columnVisibility },
    manualFiltering: true,
    manualSorting: true,
    manualPagination: true,
    pageCount,
    getRowId: ({ id, revision }) => `${id}:${revision}`,
    enableRowSelection: ({ original }) => original.status !== 'validated',
    onGlobalFilterChange: (value: string) => {
      setSearch(value)
      firstPage()
    },
    onColumnFiltersChange: (updater) => {
      setChosenFilters(functionalUpdate(updater, columnFilters))
      firstPage()
    },
    onSortingChange: (updater) => {
      setSorting(updater)
      firstPage()
    },
    onPaginationChange: setPagination,
    onRowSelectionChange: setRowSelection,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
  })

  // La page affichée a pu se vider (dernières lignes traitées) : retour à la dernière page restante.
  const { pageIndex } = pagination
  useLayoutEffect(() => {
    if (data && !isPlaceholderData && pageIndex >= pageCount) setPagination((current) => ({ ...current, pageIndex: pageCount - 1 }))
  }, [data, isPlaceholderData, pageIndex, pageCount])

  // À valider : traiter la dernière déclaration trouvée par une recherche efface celle-ci, la
  // suite s'affiche au lieu d'un tableau vide. Une recherche qui ne trouvait déjà rien reste.
  // Autres statuts : on corrige une décision, les heures d'autres membres n'ont pas à venir sous la souris.
  const pendingOnly = filteredStatuses.join() === 'pending'
  const shownFilter = `${filteredStatuses.join()}|${querySearch}`
  const previous = useRef<{ filter: string; total: number } | null>(null)
  useLayoutEffect(() => {
    if (!data || isPlaceholderData) return
    const exhausted =
      pendingOnly && querySearch !== '' && previous.current?.filter === shownFilter && previous.current.total > 0 && total === 0
    previous.current = { filter: shownFilter, total }
    if (exhausted) setSearch('')
  }, [data, isPlaceholderData, pendingOnly, querySearch, shownFilter, total])

  return (
    <div ref={areaRef} className="space-y-6">
      {isError && !data && (
        <Banner variant="destructive">
          <BannerDescription>
            Les déclarations n'ont pas pu être chargées. Rien n'a été modifié : rechargez la page.
          </BannerDescription>
        </Banner>
      )}
      {validate.isPaused && <OfflineValidationBanner onAbandon={validate.abandon} />}
      {notice && (
        <Banner ref={noticeRef} variant={notice.already ? 'info' : 'destructive'} className="scroll-mt-20 lg:scroll-mt-6">
          <BannerTitle>{notice.title}</BannerTitle>
          <BannerDescription className="space-y-2">
            <ul className="space-y-1 [overflow-wrap:anywhere]">
              {notice.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              {notice.changed && (
                <Button
                  variant={notice.already ? 'outline' : 'outline-destructive'}
                  size="sm"
                  disabled={readEntry.isPending}
                  onClick={() =>
                    readEntry.mutate(notice.changed!.id, {
                      // Relue : ni la ligne affichée ni sa révision ne sont à jour, et elle peut être hors du filtre.
                      onSuccess: (entry) => {
                        setNotice(null)
                        landing()?.focus()
                        setOpened(entry)
                      },
                      onError: (err) =>
                        toast.error(userFacingErrorMessage(err, "La déclaration n'a pas pu être ouverte. Réessayez, ou cherchez-la dans la liste.")),
                    })
                  }
                >
                  Voir la déclaration
                </Button>
              )}
              <Button
                variant={notice.already ? 'outline' : 'outline-destructive'}
                size="sm"
                onClick={() => {
                  setNotice(null)
                  landing()?.focus()
                }}
              >
                Fermer
              </Button>
            </div>
          </BannerDescription>
        </Banner>
      )}
      {!data && !isError && <p className="text-sm text-muted-foreground">Chargement...</p>}
      {data && (
        <Card role="region" aria-labelledby="hour-declarations-title">
          <CardHeader className="space-y-0">
            {/* Titre, déjà visible dans l'onglet, pour les seuls lecteurs d'écran : il reçoit le
                focus après une décision et sa description fait entendre le nombre de lignes restantes. */}
            <CardTitle
              as="h2"
              id="hour-declarations-title"
              ref={titleRef}
              tabIndex={-1}
              aria-describedby="hour-declarations-count"
              className="sr-only"
            >
              Déclarations
            </CardTitle>
            <span id="hour-declarations-count" className="sr-only">
              {counted(total, 'déclaration')}
            </span>
            <OrgHoursNote className="mb-1.5 self-start" />
            <CardDescription>
              Toutes les heures déclarées, tous exercices confondus. Seules celles qui sont validées comptent dans les
              totaux.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <DataTableToolbar
              table={table}
              searchPlaceholder="Rechercher un membre…"
              facetedFilters={[STATUS_FILTER]}
            />
            <div className="rounded-lg border">
              <DataTableContent
                table={table}
                columnCount={table.getVisibleLeafColumns().length}
                onRowClick={openDeclaration}
                emptyMessage={
                  <div className="flex flex-col items-center gap-3">
                    <span>{emptyText(filteredStatuses, querySearch !== '')}</span>
                    {querySearch !== '' && filteredStatuses.length > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-foreground"
                        onClick={() => {
                          table.setColumnFilters([])
                          // Le bouton disparaît avec le message : le focus va au titre de la vue.
                          landing()?.focus()
                        }}
                      >
                        Chercher dans tous les statuts
                      </Button>
                    )}
                  </div>
                }
              />
            </div>
            <DataTablePagination table={table} />
            <BulkValidation table={table} busy={busy} onValidate={validateEntries} />
          </CardContent>
        </Card>
      )}

      <MemberHoursSheet
        member={opened && memberOf(opened)}
        exercise={null}
        entry={opened ?? undefined}
        onEntryNotice={({ title, text, changed, already }) =>
          opened &&
          setNotice({
            title,
            lines: [already ? `${hourSpanText(opened)}.` : `${nameOf(opened)}, ${hourSpanText(opened)}. ${text}`],
            changed: changed ? opened : undefined,
            already,
          })
        }
        onClose={() => {
          closedId.current = opened?.id ?? null
          setOpened(null)
        }}
        focusFallback={landing}
      />
      <Dialog open={rejecting !== null} onOpenChange={(open) => !open && !reviewing && setRejecting(null)}>
        <DialogContent position="bottom-on-phone" className="sm:max-w-md" onCloseAutoFocus={onCloseAutoFocus}>
          <DialogHeader>
            <DialogTitle>Refuser cette déclaration ?</DialogTitle>
            <DialogDescription>
              {rejecting && hourEntryRejectionText(rejecting, hourTypes ?? [], nameOf(rejecting))}
            </DialogDescription>
          </DialogHeader>
          {rejecting && (
            <HourEntryRejectionForm
              container="dialog"
              entry={rejecting}
              onCancel={() => setRejecting(null)}
              onDone={() => {
                toast.success(`Déclaration ${ofName(nameOf(rejecting))} refusée.`)
                setRejecting(null)
              }}
              onStale={(message, { exists, already }) => {
                setNotice(
                  already
                    ? alreadyNotice(rejecting, 'refusée')
                    : {
                        title: `La déclaration ${ofName(nameOf(rejecting))} n'a pas été refusée`,
                        lines: [`${hourSpanText(rejecting)}. ${message}`],
                        changed: exists ? rejecting : undefined,
                      },
                )
                setRejecting(null)
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
