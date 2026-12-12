import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useSelectedExercise } from './exercise'
import { useHoursStore } from './store'

interface ExerciseSelectProps {
  id: string
  className?: string
}

export function ExerciseSelect({ id, className }: ExerciseSelectProps) {
  const { state } = useHoursStore()
  const { exercise, select } = useSelectedExercise()
  return (
    <div className={className}>
      <Select value={exercise.id} onValueChange={select}>
        <SelectTrigger id={id} aria-label="Exercice"
          className="w-full text-left text-foreground [&>span]:block [&>span]:min-w-0 [&>span]:flex-1 [&>span]:truncate [&>span]:text-left">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {state.exercises.map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.isReference ? `${item.name} (référence)` : item.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
