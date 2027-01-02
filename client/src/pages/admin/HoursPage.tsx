import { useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { createColumnHelper, type ColumnDef } from '@tanstack/react-table'
import type { HourType, MemberHoursRow } from '@timepick/shared'
import { CalendarRange, ClipboardCheck, Clock, Table2 } from 'lucide-react'
import { ExportButton } from '@/components/admin/ExportButton'
import { AddHoursSheet, MemberHoursSheet, type HoursMember } from '@/components/admin/MemberHoursSheet'
import { HourDeclarations } from '@/components/admin/HourDeclarations'
import { ExerciseOptionLabel } from '@/components/hours/ExerciseOptionLabel'
import { AdminLayout } from '@/components/layout/AdminLayout'
import { Badge } from '@/components/ui/badge'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DataTable, DataTableColumnHeader } from '@/components/ui/data-table'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Typography } from '@/components/ui/typography'
import { useAdminAuth } from '@/hooks/useAdminAuth'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { useExercises } from '@/hooks/useExercises'
import { useHours } from '@/hooks/useHours'
import { usePendingHourEntriesCount } from '@/hooks/useHourValidation'
import { formatIsoDay } from '@/lib/datetime'
import { hasSeveralHourTypes } from '@/lib/hourTypes'
import { formatMinutes } from '@/lib/formatMinutes'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { ofName } from '@/lib/ofName'

const HOURS_SETTINGS_HREF = '/admin/settings?tab=hours'
const EXERCISE_PARAM = 'exerciseId'
const TAB_PARAM = 'tab'
const DECLARATIONS_TAB = 'declarations'

const columnHelper = createColumnHelper<MemberHoursRow>()

/** Chiffres tabulaires : les valeurs d'une colonne se comparent d'un coup d'œil. */
const numericCell = 'tabular-nums'

/** Membre d'une ligne du tableau, pour le panneau de ses heures. */
const memberOf = (row: MemberHoursRow): HoursMember => ({
  id: row.userId,
  name: [row.firstName, row.lastName].filter(Boolean).join(' '),
})

/**
 * Colonnes du tableau : une par type d'heures (AD-5, FR101), entre les
 * créneaux réalisés et les absences ; avec un seul type, la seule colonne
 * « Heures réalisées » d'avant les types (D5).
 *
 * `accessor()` et non `display()` : seul un accesseur rend la colonne triable.
 * La recherche ne porte que sur les noms (`enableGlobalFilter: false` sur les
 * nombres : taper « 1 » ne doit pas retenir chaque membre à 1 absence).
 */
function buildColumns(
  hourTypes: HourType[],
  openMember: (row: MemberHoursRow) => void,
): Array<ColumnDef<MemberHoursRow, unknown>> {
  const severalTypes = hasSeveralHourTypes(hourTypes)
  // Tri sur les minutes : l'unité canonique, jamais la chaîne affichée.
  const typeColumns = hourTypes.map((type) => {
    const title = severalTypes ? type.name : 'Heures réalisées'
    return columnHelper.accessor((row) => row.totals.find((t) => t.hourTypeId === type.id)?.total.minutes ?? 0, {
      id: severalTypes ? `type-${type.id}` : 'realizedMinutes',
      header: ({ column }) => <DataTableColumnHeader column={column} title={title} />,
      cell: ({ getValue }) => <span className={numericCell}>{formatMinutes(getValue())}</span>,
      meta: { label: title },
      enableGlobalFilter: false,
    })
  })

  return [
    columnHelper.accessor('firstName', {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Prénom" />,
      // Bouton focalisable : la ligne s'ouvre au clavier (le clic sur la ligne en est le raccourci souris).
      cell: ({ row, getValue }) => (
        <Button
          variant="link"
          size="sm"
          className="h-auto min-h-6 p-0 font-medium"
          aria-label={`Heures ${ofName(memberOf(row.original).name)}`}
          onClick={() => openMember(row.original)}
        >
          {getValue()}
        </Button>
      ),
      meta: { label: 'Prénom' },
      enableHiding: false,
    }),
    // Nom absent : `undefined`, rangé en dernier dans les deux sens, comme le
    // serveur (`NULLS LAST`) ; une chaîne vide passerait en tête en croissant.
    columnHelper.accessor((row) => row.lastName ?? undefined, {
      id: 'lastName',
      header: ({ column }) => <DataTableColumnHeader column={column} title="Nom" />,
      cell: ({ getValue }) => getValue() ?? <span className="text-muted-foreground">—</span>,
      meta: { label: 'Nom' },
      sortUndefined: 'last',
    }),
    columnHelper.accessor('realizedSlots', {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Créneaux réalisés" />,
      cell: ({ getValue }) => <span className={numericCell}>{getValue()}</span>,
      // Colonne secondaire masquée sous md : une colonne de moins sur mobile ; à partir de deux
      // types, le tableau défile horizontalement dans son cadre.
      meta: { label: 'Créneaux réalisés', className: 'hidden md:table-cell' },
      enableGlobalFilter: false,
    }),
    ...typeColumns,
    columnHelper.accessor('absences', {
      header: ({ column }) => <DataTableColumnHeader column={column} title="Absences" />,
      cell: ({ getValue }) => <span className={numericCell}>{getValue()}</span>,
      meta: { label: 'Absences' },
      enableGlobalFilter: false,
    }),
    // Le helper type chaque colonne par sa valeur ; DataTable attend une liste
    // homogène. Les cellules ne lisent que leur propre `getValue()`.
  ] as Array<ColumnDef<MemberHoursRow, unknown>>
}

/**
 * Heures (`/admin/heures`) : « Totaux par membre » (FR69–FR71, FR101), vue
 * d'arrivée, et « Déclarations » (`?tab=declarations`).
 *
 * Le serveur résout l'exercice affiché (AD-9) : sans choix explicite, c'est la
 * référence ; le choix de l'admin vit dans l'URL (`?exerciseId=`) pour
 * survivre au rechargement et se partager.
 */
export default function HoursPage() {
  const { isAuthChecked } = useAdminAuth()
  useDocumentTitle()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedId = searchParams.get(EXERCISE_PARAM) ?? undefined

  const exercisesQuery = useExercises()
  const hoursQuery = useHours(requestedId)
  const pendingCount = usePendingHourEntriesCount()
  const exercises = useMemo(() => exercisesQuery.data ?? [], [exercisesQuery.data])
  const hourTypes = hoursQuery.data?.hourTypes
  const [openMember, setOpenMember] = useState<HoursMember | null>(null)
  const [adding, setAdding] = useState(false)
  // Repère du focus quand le panneau d'un membre sorti du tableau se ferme.
  const addRef = useRef<HTMLButtonElement>(null)
  const declarationsTabRef = useRef<HTMLButtonElement>(null)
  const showDeclarations = searchParams.get(TAB_PARAM) === DECLARATIONS_TAB
  const columns = useMemo(() => buildColumns(hourTypes ?? [], (row) => setOpenMember(memberOf(row))), [hourTypes])

  const showTab = (tab: string) => {
    setSearchParams(
      (params) => {
        if (tab === DECLARATIONS_TAB) params.set(TAB_PARAM, tab)
        else params.delete(TAB_PARAM)
        return params
      },
      { replace: true },
    )
  }

  const selectExercise = (id: string) => {
    setSearchParams(
      (params) => {
        params.set(EXERCISE_PARAM, id)
        return params
      },
      { replace: true },
    )
  }

  if (!isAuthChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-muted/40">
        <Typography color="muted">Vérification des droits d'accès...</Typography>
      </div>
    )
  }

  const exercise = hoursQuery.data?.exercise ?? null
  // Seule une valeur présente dans la liste a un libellé : sinon (exercice
  // supprimé, ou créé après la liste en cache) le sélecteur reste sur son
  // invite plutôt que d'afficher un déclencheur vide.
  const selectedId = exercises.find((item) => item.id === (exercise?.id ?? requestedId))?.id ?? ''
  // `isPending` et non `isLoading` : hors ligne, une requête en pause n'a ni
  // données ni erreur, et « Aucun exercice » serait affiché à tort.
  const isPending = exercisesQuery.isPending || hoursQuery.isPending
  const loadFailed = exercisesQuery.isError || hoursQuery.isError

  const noExercise = exercisesQuery.isSuccess && exercises.length === 0

  let content: React.ReactNode
  if (noExercise) {
    // FR70 : aucun exercice, aucune donnée — invitation à en créer un. Avant
    // l'erreur du tableau : un `?exerciseId=` périmé répond 404, mais la seule
    // action utile reste de créer un exercice.
    content = (
      <Card>
        <CardHeader className="items-center text-center">
          <CalendarRange className="size-8 text-muted-foreground" aria-hidden="true" />
          <CardTitle as="h2">Aucun exercice</CardTitle>
          <CardDescription>
            Les heures réalisées se comptent par exercice (année scolaire, trimestre…). Créez un exercice pour
            afficher les heures de chaque membre.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center">
          <Button asChild>
            <Link to={HOURS_SETTINGS_HREF}>Créer un exercice</Link>
          </Button>
        </CardContent>
      </Card>
    )
  } else if (isPending) {
    content = <p className="text-sm text-muted-foreground">Chargement...</p>
  } else if (loadFailed) {
    content = (
      <Banner variant="destructive">
        <BannerDescription>
          {userFacingErrorMessage(
            exercisesQuery.error ?? hoursQuery.error,
            "Les heures n'ont pas pu être chargées. Rien n'a été modifié : rechargez la page.",
          )}
        </BannerDescription>
      </Banner>
    )
  } else if (!exercise) {
    // FR68 : des exercices, mais aucune référence ni choix — invitation à choisir.
    content = (
      <Banner variant="info" role="status">
        <BannerDescription>
          Aucun exercice de référence n'est désigné. Choisissez un exercice ci-dessus pour afficher ses heures, ou
          désignez une référence dans{' '}
          <Link to={HOURS_SETTINGS_HREF} className="font-medium underline underline-offset-4">
            Paramètres → Heures
          </Link>
          .
        </BannerDescription>
      </Banner>
    )
  } else {
    const rows = hoursQuery.data?.rows ?? []
    content = (
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(row) => row.userId}
        onRowClick={(row) => setOpenMember(memberOf(row))}
        searchPlaceholder="Rechercher un membre…"
        // L'exercice exporté est celui que le serveur a résolu pour ce
        // tableau, jamais le paramètre d'URL (absent quand la référence s'applique).
        toolbarActions={
          <ExportButton exportType="hours" exerciseId={exercise.id} size="sm" />
        }
        // Le même emplacement sert l'exercice vide et la recherche sans
        // résultat : deux causes, deux phrases.
        emptyMessage={
          rows.length === 0
            ? 'Aucune heure comptée ni absence dans cet exercice.'
            : 'Aucun membre ne correspond à la recherche.'
        }
      />
    )
  }

  return (
    <AdminLayout
      pageActions={
        <Button ref={addRef} onClick={() => setAdding(true)}>
          Ajouter des heures
        </Button>
      }
    >
      <div className="space-y-6">
        <ToggleGroup
          type="single"
          value={showDeclarations ? DECLARATIONS_TAB : 'totals'}
          onValueChange={(tab) => { if (tab) showTab(tab) }}
          className="inline-flex flex-nowrap rounded-md border p-1"
          aria-label="Vues des heures"
        >
          <ToggleGroupItem value="totals" aria-label="Totaux par membre" className="shrink-0 gap-1.5 px-2 sm:px-3">
            <Table2 className="hidden h-4 w-4 shrink-0 min-[360px]:block" aria-hidden="true" />
            Totaux par membre
          </ToggleGroupItem>
          <ToggleGroupItem
            ref={declarationsTabRef}
            value={DECLARATIONS_TAB}
            aria-label={pendingCount > 0 ? `Déclarations, ${pendingCount} à valider` : 'Déclarations'}
            className="shrink-0 gap-1.5 px-2 sm:px-3"
          >
            <ClipboardCheck className="hidden h-4 w-4 shrink-0 min-[360px]:block" aria-hidden="true" />
            Déclarations
            {pendingCount > 0 && <Badge variant="warning" className="tabular-nums">{pendingCount}</Badge>}
          </ToggleGroupItem>
        </ToggleGroup>

        {!showDeclarations && pendingCount > 0 && (
          <Banner variant="warning" role="status">
            <Clock aria-hidden="true" />
            <BannerDescription className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <span>
                Des heures déclarées par des membres sont à valider. Elles ne comptent pas encore dans les totaux.
              </span>
              <Button
                variant="outline-warning"
                size="sm"
                onClick={() => {
                  showTab(DECLARATIONS_TAB)
                  // Le bloc disparaît avec son bouton : le focus va à la vue ouverte.
                  declarationsTabRef.current?.focus()
                }}
              >
                Traiter
              </Button>
            </BannerDescription>
          </Banner>
        )}

        {showDeclarations ? (
          <HourDeclarations onOpenMember={setOpenMember} />
        ) : noExercise ? (
          content
        ) : (
          <Card role="region" aria-labelledby="member-totals-title">
            <CardHeader className="space-y-0">
              {/* Dit par l'onglet juste au-dessus : titre pour les seuls lecteurs d'écran. */}
              <CardTitle as="h2" id="member-totals-title" className="sr-only">
                Totaux par membre
              </CardTitle>
              <CardDescription>
                Heures comptées dans l'exercice choisi : créneaux terminés des événements publiés et heures déclarées validées.
                Une heure compte dans l'exercice où elle commence ; une absence n'entre pas dans les heures.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {exercises.length > 0 && !exercisesQuery.isError && (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="hours-exercise">Exercice</Label>
                    <Select value={selectedId} onValueChange={selectExercise}>
                      <SelectTrigger id="hours-exercise" className="w-full text-left sm:w-[320px] [&>span]:block [&>span]:min-w-0 [&>span]:flex-1">
                        <SelectValue placeholder="Choisir un exercice" />
                      </SelectTrigger>
                      <SelectContent className="max-w-[var(--radix-select-trigger-width)]">
                        {exercises.map((item) => (
                          <SelectItem key={item.id} value={item.id} textValue={item.name}>
                            <ExerciseOptionLabel name={item.name} isReference={item.isReference} />
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {exercise && (
                    <Typography variant="body-sm" color="muted" className="tabular-nums sm:pb-2">
                      Du {formatIsoDay(exercise.startsOn)} au {formatIsoDay(exercise.endsOn)}
                    </Typography>
                  )}
                </div>
              )}

              {content}
            </CardContent>
          </Card>
        )}
      </div>
      <MemberHoursSheet
        member={openMember}
        exercise={exercise}
        onClose={() => setOpenMember(null)}
        focusFallback={() => addRef.current}
      />
      <AddHoursSheet open={adding} onClose={() => setAdding(false)} />
    </AdminLayout>
  )
}
