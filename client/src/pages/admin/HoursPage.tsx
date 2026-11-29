import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { createColumnHelper, type ColumnDef } from '@tanstack/react-table'
import type { MemberHoursRow } from '@timepick/shared'
import { CalendarRange } from 'lucide-react'
import { ExportButton } from '@/components/admin/ExportButton'
import { AdminLayout } from '@/components/layout/AdminLayout'
import { Badge } from '@/components/ui/badge'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DataTable, DataTableColumnHeader } from '@/components/ui/data-table'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Typography } from '@/components/ui/typography'
import { useAdminAuth } from '@/hooks/useAdminAuth'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { useExercises } from '@/hooks/useExercises'
import { useHours } from '@/hooks/useHours'
import { formatIsoDay } from '@/lib/datetime'
import { formatMinutes } from '@/lib/formatMinutes'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'

const EXERCISES_SETTINGS_HREF = '/admin/settings?tab=exercises'
const EXERCISE_PARAM = 'exerciseId'

const columnHelper = createColumnHelper<MemberHoursRow>()

/** Chiffres tabulaires : les valeurs d'une colonne se comparent d'un coup d'œil. */
const numericCell = 'tabular-nums'

// `accessor()` et non `display()` : seul un accesseur rend la colonne triable.
// La recherche ne porte que sur les noms (`enableGlobalFilter: false` sur les
// nombres : taper « 1 » ne doit pas retenir chaque membre à 1 absence).
const columns = [
  columnHelper.accessor('firstName', {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Prénom" />,
    cell: ({ getValue }) => <span className="font-medium">{getValue()}</span>,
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
    // Colonne secondaire masquée sous md : sur mobile, les heures restent visibles sans défilement.
    meta: { label: 'Créneaux réalisés', className: 'hidden md:table-cell' },
    enableGlobalFilter: false,
  }),
  // Tri sur les minutes : l'unité canonique, jamais la chaîne affichée.
  columnHelper.accessor((row) => row.realized.minutes, {
    id: 'realizedMinutes',
    header: ({ column }) => <DataTableColumnHeader column={column} title="Heures réalisées" />,
    cell: ({ getValue }) => <span className={numericCell}>{formatMinutes(getValue())}</span>,
    meta: { label: 'Heures réalisées' },
    enableGlobalFilter: false,
  }),
  columnHelper.accessor('absences', {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Absences" />,
    cell: ({ getValue }) => <span className={numericCell}>{getValue()}</span>,
    meta: { label: 'Absences' },
    enableGlobalFilter: false,
  }),
  // Le helper type chaque colonne par sa valeur ; DataTable attend une liste
  // homogène. Les cellules ne lisent que leur propre `getValue()`.
] as Array<ColumnDef<MemberHoursRow, unknown>>

/**
 * Tableau des heures par membre (`/admin/heures`, FR69–FR70).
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
  const exercises = useMemo(() => exercisesQuery.data ?? [], [exercisesQuery.data])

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

  let content: React.ReactNode
  if (exercisesQuery.isSuccess && exercises.length === 0) {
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
            <Link to={EXERCISES_SETTINGS_HREF}>Créer un exercice</Link>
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
          <Link to={EXERCISES_SETTINGS_HREF} className="font-medium underline underline-offset-4">
            Paramètres → Exercices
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
        searchPlaceholder="Rechercher un membre…"
        // L'exercice exporté est celui que le serveur a résolu pour ce
        // tableau, jamais le paramètre d'URL (absent quand la référence s'applique).
        toolbarActions={<ExportButton exportType="hours" exerciseId={exercise.id} size="sm" />}
        // Le même emplacement sert l'exercice vide et la recherche sans
        // résultat : deux causes, deux phrases.
        emptyMessage={
          rows.length === 0
            ? 'Aucune réservation réalisée ni absence dans cet exercice.'
            : 'Aucun membre ne correspond à la recherche.'
        }
      />
    )
  }

  return (
    <AdminLayout>
      <div className="space-y-6">
        <Typography variant="body-sm" color="muted">
          Créneaux terminés des événements publiés, par membre. Un créneau compte dans l'exercice où il commence ; une
          absence n'entre pas dans les heures.
        </Typography>

        {exercises.length > 0 && !exercisesQuery.isError && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:gap-4">
            <div className="space-y-2">
              <Label htmlFor="hours-exercise">Exercice</Label>
              <Select value={selectedId} onValueChange={selectExercise}>
                <SelectTrigger id="hours-exercise" className="w-full sm:w-[320px]">
                  <SelectValue placeholder="Choisir un exercice" />
                </SelectTrigger>
                <SelectContent>
                  {exercises.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.isReference ? `${item.name} (référence)` : item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {exercise && (
              <div className="flex flex-wrap items-center gap-2 sm:pb-2">
                <Typography variant="body-sm" color="muted" className="tabular-nums">
                  Du {formatIsoDay(exercise.startsOn)} au {formatIsoDay(exercise.endsOn)}
                </Typography>
                {exercise.isReference && <Badge variant="info">Référence</Badge>}
              </div>
            )}
          </div>
        )}

        {content}
      </div>
    </AdminLayout>
  )
}
