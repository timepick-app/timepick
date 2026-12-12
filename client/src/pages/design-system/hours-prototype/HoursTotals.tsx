import { Typography } from '@/components/ui/typography'
import { formatMinutes } from '@/lib/formatMinutes'
import type { Exercise, ProtoState } from './model'
import { exercisePeriod } from './exercise'

interface HoursTotalsProps {
  state: ProtoState
  totals: Map<string, number>
  exercise: Exercise
}

/**
 * Totaux d'heures : lignes « nom du type — total » puis la période ; avec un
 * seul type, le grand chiffre unique. Même composant sur Mon agenda et Mes heures.
 */
export function HoursTotals({ state, totals, exercise }: HoursTotalsProps) {
  const multiType = state.types.length >= 2
  return (
    <div className="space-y-2">
      {multiType ? (
        <dl className="space-y-2">
          {state.types.map((type) => (
            <div
              key={type.id}
              className="flex items-baseline justify-between gap-3"
            >
              <dt className="text-sm">{type.name}</dt>
              <dd className="text-2xl font-semibold tabular-nums">
                {formatMinutes(totals.get(type.id) ?? 0)}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <div className="text-4xl font-semibold tabular-nums">
          {formatMinutes(totals.get(state.types[0].id) ?? 0)}
        </div>
      )}
      <Typography variant="body-sm" color="muted" className="tabular-nums">
        {exercisePeriod(exercise)}
      </Typography>
    </div>
  )
}
