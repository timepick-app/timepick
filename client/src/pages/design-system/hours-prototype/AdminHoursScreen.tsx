import { useMemo, useState } from 'react'
import { createColumnHelper, type ColumnDef } from '@tanstack/react-table'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DataTable, DataTableColumnHeader } from '@/components/ui/data-table'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Typography } from '@/components/ui/typography'
import { formatMinutes } from '@/lib/formatMinutes'
import { AdminMemberSheet } from './AdminMemberSheet'
import { DeclarationForm } from './DeclarationForm'
import { exercisePeriod, useSelectedExercise } from './exercise'
import { ExerciseSelect } from './exerciseSelect'
import {
  durationMinutes,
  entriesForMember,
  inExercise,
  isCounted,
} from './model'
import { PageHeader } from './PageHeader'
import { useHoursStore } from './store'

interface Row {
  id: string
  firstName: string
  lastName: string
  slots: number
  absences: number
  minutes: Record<string, number>
}

const columnHelper = createColumnHelper<Row>()
const numeric = 'tabular-nums'

/** Heures par membre (`/admin/heures`) : une colonne par type, panneau du membre au clic sur la ligne. */
export function AdminHoursScreen() {
  const { state } = useHoursStore()
  const { exercise } = useSelectedExercise()
  const [openMemberId, setOpenMemberId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [addMemberId, setAddMemberId] = useState<string | null>(null)
  const multiType = state.types.length >= 2

  const rows = useMemo<Row[]>(
    () =>
      state.members.flatMap((member) => {
        const entries = entriesForMember(state, member.id).filter((e) =>
          inExercise(e.day, exercise),
        )
        const counted = entries.filter(isCounted)
        if (counted.length === 0) return []
        const minutes: Record<string, number> = {}
        for (const entry of counted) {
          minutes[entry.typeId] =
            (minutes[entry.typeId] ?? 0) +
            durationMinutes(entry.start, entry.end)
        }
        return [
          {
            id: member.id,
            firstName: member.firstName,
            lastName: member.lastName,
            slots: counted.filter((e) => e.kind === 'slot').length,
            absences: entries.filter((e) => e.kind === 'slot' && e.absent)
              .length,
            minutes,
          },
        ]
      }),
    [state, exercise],
  )

  const columns = useMemo(() => {
    const typeColumns = multiType
      ? state.types.map((type) =>
          columnHelper.accessor((row) => row.minutes[type.id] ?? 0, {
            id: `type-${type.id}`,
            header: ({ column }) => (
              <DataTableColumnHeader column={column} title={type.name} />
            ),
            cell: ({ getValue }) => (
              <span className={numeric}>{formatMinutes(getValue())}</span>
            ),
            meta: { label: type.name },
            enableGlobalFilter: false,
          }),
        )
      : [
          columnHelper.accessor((row) => row.minutes[state.types[0].id] ?? 0, {
            id: 'realizedMinutes',
            header: ({ column }) => (
              <DataTableColumnHeader column={column} title="Heures réalisées" />
            ),
            cell: ({ getValue }) => (
              <span className={numeric}>{formatMinutes(getValue())}</span>
            ),
            meta: { label: 'Heures réalisées' },
            enableGlobalFilter: false,
          }),
        ]
    return [
      columnHelper.accessor('firstName', {
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Prénom" />
        ),
        cell: ({ row, getValue }) => (
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 font-medium"
            data-member-id={row.original.id}
            onClick={() => setOpenMemberId(row.original.id)}
          >
            {getValue()}
          </Button>
        ),
        meta: { label: 'Prénom' },
        enableHiding: false,
      }),
      columnHelper.accessor('lastName', {
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Nom" />
        ),
        meta: { label: 'Nom' },
      }),
      columnHelper.accessor('slots', {
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Créneaux réalisés" />
        ),
        cell: ({ getValue }) => <span className={numeric}>{getValue()}</span>,
        meta: { label: 'Créneaux réalisés', className: 'hidden md:table-cell' },
        enableGlobalFilter: false,
      }),
      ...typeColumns,
      columnHelper.accessor('absences', {
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Absences" />
        ),
        cell: ({ getValue }) => <span className={numeric}>{getValue()}</span>,
        meta: { label: 'Absences' },
        enableGlobalFilter: false,
      }),
    ] as Array<ColumnDef<Row, unknown>>
  }, [state.types, multiType])

  // Le DataTable du DS n'active pas la ligne au clic simple : le clic sur une ligne délègue au bouton du prénom.
  const handleRowClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('button, a, thead')) return
    target
      .closest('tbody tr')
      ?.querySelector<HTMLButtonElement>('button[data-member-id]')
      ?.click()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Heures"
        actions={
          <>
            <ExerciseSelect
              id="admin-exercise"
              className="w-full sm:w-[320px]"
            />
            <Button
              variant="outline"
              onClick={() =>
                toast.info("Export fictif : aucun fichier n'est produit.")
              }
            >
              <Download aria-hidden="true" />
              Exporter
            </Button>
            <Button
              onClick={() => {
                setAddMemberId(null)
                setAdding(true)
              }}
            >
              Ajouter des heures
            </Button>
          </>
        }
      />
      <Typography variant="body-sm" color="muted" className="tabular-nums">
        {exercisePeriod(exercise)}. Créneaux terminés des événements publiés et
        heures déclarées, par membre. Une absence n'entre pas dans les heures.
      </Typography>

      {/* Raccourci souris ; le clavier passe par le bouton du prénom. */}
      <div onClick={handleRowClick} className="[&_tbody_tr]:cursor-pointer">
        <DataTable
          columns={columns}
          data={rows}
          getRowId={(row) => row.id}
          searchPlaceholder="Rechercher un membre…"
          emptyMessage="Aucun membre ne correspond à la recherche."
        />
      </div>

      <AdminMemberSheet
        memberId={openMemberId}
        exercise={exercise}
        onClose={() => setOpenMemberId(null)}
      />

      <Sheet open={adding} onOpenChange={setAdding}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-6 sm:max-w-lg"
        >
          <SheetHeader>
            <SheetTitle>Ajouter des heures</SheetTitle>
            <SheetDescription>
              Ces heures comptent dès leur enregistrement.
            </SheetDescription>
          </SheetHeader>
          <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
            <DeclarationForm
              key={addMemberId ?? 'none'}
              container="sheet"
              idPrefix="admin-add"
              actor="admin"
              memberId={addMemberId}
              memberPicker={{ onChange: setAddMemberId }}
              editing={null}
              onDone={() => setAdding(false)}
              onCancel={() => setAdding(false)}
            />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
