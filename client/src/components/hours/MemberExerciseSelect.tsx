import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMyExercises } from '@/hooks/useExercises'
import { EXERCISE_PARAM, useMemberHours } from '@/hooks/useMyHours'
import { cn } from '@/lib/utils'
import { Label } from '@/components/ui/label'
import { ExerciseOptionLabel } from '@/components/hours/ExerciseOptionLabel'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/** Valeur du sélecteur pour « Depuis le début » (aucune référence) ; jamais un UUID. */
const ALL_TIME = 'all-time'

interface MemberExerciseSelectProps {
  id: string
  /** Libellé « Exercice » visible au-dessus ; sinon nom accessible seul (en-tête de page). */
  showLabel?: boolean
  className?: string
}

/**
 * Sélecteur d'exercice des heures du membre (Mon agenda, en-tête de Mes
 * heures) : exercices de la liste, avec « Depuis le début » quand aucune
 * référence n'est désignée. Le choix vit dans l'URL. Rien sans exercice.
 */
export function MemberExerciseSelect({ id, showLabel = false, className }: MemberExerciseSelectProps) {
  const [, setSearchParams] = useSearchParams()
  const { requestedId, data } = useMemberHours()
  const exercisesQuery = useMyExercises()
  const exercises = useMemo(() => exercisesQuery.data ?? [], [exercisesQuery.data])
  if (exercises.length === 0) return null
  const hasReference = exercises.some((item) => item.isReference)

  // Valeur : l'exercice résolu par le serveur, ou la demande en cours de
  // chargement. Seule une valeur présente dans la liste a un libellé.
  const wanted = data === undefined ? requestedId : (data.exercise?.id ?? ALL_TIME)
  const selectedValue =
    wanted === ALL_TIME
      ? hasReference
        ? ''
        : ALL_TIME
      : (exercises.find((item) => item.id === wanted)?.id ?? '')

  const select = (value: string) => {
    setSearchParams(
      (params) => {
        if (value === ALL_TIME) params.delete(EXERCISE_PARAM)
        else params.set(EXERCISE_PARAM, value)
        return params
      },
      { replace: true },
    )
  }

  return (
    <div className={cn('space-y-2', className)}>
      {showLabel && <Label htmlFor={id}>Exercice</Label>}
      <Select value={selectedValue} onValueChange={select}>
        <SelectTrigger
          id={id}
          aria-label={showLabel ? undefined : 'Exercice'}
          className="w-full text-left [&>span]:block [&>span]:min-w-0 [&>span]:flex-1 [&>span]:truncate"
        >
          <SelectValue placeholder="Choisir un exercice" />
        </SelectTrigger>
        <SelectContent className="max-w-[var(--radix-select-trigger-width)]">
          {!hasReference && <SelectItem value={ALL_TIME}>Depuis le début</SelectItem>}
          {exercises.map((item) => (
            <SelectItem key={item.id} value={item.id} textValue={item.name}>
              <ExerciseOptionLabel name={item.name} isReference={item.isReference} />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
