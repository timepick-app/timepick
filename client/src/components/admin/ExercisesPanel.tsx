import { useState } from 'react'
import type { Exercise } from '@timepick/shared'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { ReportProblemButton } from '@/components/feedback/ReportProblemButton'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useDeleteExercise, useExercises, useSetReferenceExercise } from '@/hooks/useExercises'
import { formatIsoDay } from '@/lib/datetime'
import { ExerciseFormDialog } from './ExerciseFormDialog'

/**
 * Paramètres → Exercices : périodes nommées servant à compter les heures
 * réalisées, et désignation de l'exercice de référence (affiché par défaut).
 */
export function ExercisesPanel() {
  const { data: exercises = [], isLoading, error } = useExercises()
  const { mutate: setReference, isPending: isSettingReference } = useSetReferenceExercise()
  const { mutate: deleteExercise, isPending: isDeleting } = useDeleteExercise()

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Exercise | null>(null)
  const [deleting, setDeleting] = useState<Exercise | null>(null)

  const openForm = (exercise: Exercise | null) => {
    setEditing(exercise)
    setFormOpen(true)
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-4 space-y-0 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle as="h2">Exercices</CardTitle>
          <CardDescription>
            Périodes sur lesquelles les heures réalisées sont comptées (année scolaire, trimestre…). Elles peuvent
            se chevaucher. L'exercice de référence est affiché par défaut.
          </CardDescription>
        </div>
        <div className="flex flex-wrap justify-end gap-2 max-sm:[&>button]:flex-1">
          <Button onClick={() => openForm(null)}>
            <Plus aria-hidden="true" />
            Nouvel exercice
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {error ? (
          <Banner variant="destructive">
            <BannerDescription>
              <p>
                Les exercices n'ont pas pu être chargés. Rechargez la page. <ReportProblemButton inline />
              </p>
            </BannerDescription>
          </Banner>
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Chargement...</p>
        ) : exercises.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aucun exercice. Créez-en un pour suivre les heures réalisées par période.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Exercice</TableHead>
                <TableHead>Début</TableHead>
                <TableHead>Fin</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {exercises.map((exercise) => (
                <TableRow key={exercise.id}>
                  <TableCell className="font-medium">
                    <span className="flex flex-wrap items-center gap-2">
                      {exercise.name}
                      {exercise.isReference && <Badge variant="info">Référence</Badge>}
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums">{formatIsoDay(exercise.startsOn)}</TableCell>
                  <TableCell className="tabular-nums">{formatIsoDay(exercise.endsOn)}</TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      {!exercise.isReference && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setReference(exercise)}
                          disabled={isSettingReference}
                        >
                          Définir comme référence
                        </Button>
                      )}
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        onClick={() => openForm(exercise)}
                        aria-label={`Modifier l'exercice ${exercise.name}`}
                      >
                        <Pencil aria-hidden="true" />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        onClick={() => setDeleting(exercise)}
                        aria-label={`Supprimer l'exercice ${exercise.name}`}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <ExerciseFormDialog exercise={editing} open={formOpen} onOpenChange={setFormOpen} />

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setDeleting(null)
        }}
      >
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer l'exercice ?</AlertDialogTitle>
            <AlertDialogDescription>
              L'exercice <strong>{deleting?.name}</strong> sera supprimé. Aucune réservation ni absence n'est
              modifiée : seule cette période de comptage disparaît.
              {deleting?.isReference &&
                " C'est l'exercice de référence : aucun autre ne sera désigné automatiquement."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Annuler</AlertDialogCancel>
            <Button
              variant="outline-destructive"
              disabled={isDeleting}
              onClick={() => {
                if (deleting) deleteExercise(deleting, { onSuccess: () => setDeleting(null) })
              }}
            >
              {isDeleting ? 'Suppression...' : 'Supprimer'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
