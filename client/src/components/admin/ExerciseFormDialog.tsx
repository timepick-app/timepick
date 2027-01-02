import { useState, type FormEvent } from 'react'
import type { Exercise } from '@timepick/shared'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { DatePicker } from '@/components/ui/date-picker'
import type { OrgDay } from '@/lib/orgTime'
import { noPasswordManager } from '@/lib/passwordManagers'
import { useSaveExercise } from '@/hooks/useExercises'

interface ExerciseFormDialogProps {
  /** Exercice modifié ; `null` = création. */
  exercise: Exercise | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Création / modification d'un exercice.
 *
 * Modifier les dates d'un exercice TERMINÉ (`isEnded`, calculé par le serveur
 * en heure de l'organisation) passe par une étape de confirmation annonçant le
 * recalcul de ses heures — dans la même modale, pas une modale imbriquée.
 * Renommer seul ne recalcule rien et n'est pas confirmé.
 *
 * Les bornes sont des jours civils de l'organisation (`OrgDay`, colonnes
 * `DATE`), saisies et envoyées sans jamais passer par un instant.
 */
export function ExerciseFormDialog({ exercise, open, onOpenChange }: ExerciseFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {/* Radix démonte le contenu une fois la fermeture animée : chaque
            ouverture remonte un formulaire neuf, initialisé sur l'exercice courant. */}
        <ExerciseForm exercise={exercise} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function ExerciseForm({ exercise, onClose }: { exercise: Exercise | null; onClose: () => void }) {
  const [name, setName] = useState(exercise?.name ?? '')
  // Les bornes reçues sont des `DATE` : jours civils de l'organisation.
  const [startsOn, setStartsOn] = useState<OrgDay | null>((exercise?.startsOn as OrgDay | undefined) ?? null)
  const [endsOn, setEndsOn] = useState<OrgDay | null>((exercise?.endsOn as OrgDay | undefined) ?? null)
  const [confirming, setConfirming] = useState(false)
  const { mutate: save, isPending } = useSaveExercise()

  const endBeforeStart = startsOn !== null && endsOn !== null && endsOn < startsOn
  const reason = !name.trim()
    ? "Renseignez le nom de l'exercice."
    : !startsOn || !endsOn
      ? 'Choisissez une date de début et une date de fin.'
      : endBeforeStart
        ? 'La date de fin doit être égale ou postérieure à la date de début.'
        : null
  const datesChanged = exercise !== null && (startsOn !== exercise.startsOn || endsOn !== exercise.endsOn)

  const submit = () => {
    if (!startsOn || !endsOn) return
    save(
      { id: exercise?.id, input: { name: name.trim(), startsOn, endsOn } },
      { onSuccess: onClose, onError: () => setConfirming(false) },
    )
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (reason) return
    if (exercise?.isEnded && datesChanged) {
      setConfirming(true)
      return
    }
    submit()
  }

  if (confirming && exercise) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Recalculer les heures de cet exercice ?</DialogTitle>
          <DialogDescription>
            L'exercice <strong>{exercise.name}</strong> est terminé. Modifier ses dates recalcule les heures
            réalisées qui lui sont rattachées : le tableau des heures et les exports de cet exercice changeront.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setConfirming(false)} disabled={isPending}>
            Revenir au formulaire
          </Button>
          <Button type="button" onClick={submit} disabled={isPending}>
            {isPending ? 'Enregistrement...' : 'Modifier les dates'}
          </Button>
        </DialogFooter>
      </>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <DialogHeader>
        <DialogTitle>{exercise ? "Modifier l'exercice" : 'Nouvel exercice'}</DialogTitle>
        <DialogDescription>
          Période nommée sur laquelle les heures réalisées sont comptées. Les exercices peuvent se chevaucher.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-2">
        <Label htmlFor="exercise-name">Nom</Label>
        <Input
          id="exercise-name"
          {...noPasswordManager}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ex. : Année 2025-2026"
          maxLength={100}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="exercise-starts-on">Début</Label>
          <DatePicker
            id="exercise-starts-on"
            value={startsOn}
            onChange={setStartsOn}
            captionLayout="dropdown"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="exercise-ends-on">Fin (incluse)</Label>
          <DatePicker
            id="exercise-ends-on"
            value={endsOn}
            onChange={setEndsOn}
            minDate={startsOn ?? undefined}
            captionLayout="dropdown"
            aria-invalid={endBeforeStart || undefined}
            aria-describedby={endBeforeStart ? 'exercise-ends-on-error' : undefined}
          />
          {endBeforeStart && (
            <p id="exercise-ends-on-error" className="text-xs text-destructive" role="alert">
              La fin précède le début.
            </p>
          )}
        </div>
      </div>

      {reason && (
        <p id="exercise-form-reason" className="text-xs text-muted-foreground">
          {reason}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
          Annuler
        </Button>
        <Button
          type="submit"
          disabled={reason !== null || isPending}
          aria-describedby={reason ? 'exercise-form-reason' : undefined}
        >
          {isPending ? 'Enregistrement...' : 'Enregistrer'}
        </Button>
      </DialogFooter>
    </form>
  )
}
