import { useSearchParams } from 'react-router-dom'
import { formatIsoDay } from '@/lib/datetime'
import type { Exercise } from './model'
import { useHoursStore } from './store'

const EXERCISE_PARAM = 'exerciseId'

/** Exercice affiché : le choix de l'URL, sinon la référence. */
export function useSelectedExercise(): {
  exercise: Exercise
  select: (id: string) => void
} {
  const { state } = useHoursStore()
  const [params, setParams] = useSearchParams()
  const requested = params.get(EXERCISE_PARAM)
  const exercise =
    state.exercises.find((x) => x.id === requested) ??
    state.exercises.find((x) => x.isReference) ??
    state.exercises[0]
  return {
    exercise,
    select: (id) =>
      setParams(
        (previous) => {
          previous.set(EXERCISE_PARAM, id)
          return previous
        },
        { replace: true },
      ),
  }
}

export function exercisePeriod(exercise: Exercise): string {
  return `Du ${formatIsoDay(exercise.startsOn)} au ${formatIsoDay(exercise.endsOn)}`
}
