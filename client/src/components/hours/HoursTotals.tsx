import type { HourType, HoursTypeTotal } from '@timepick/shared'
import { formatMinutes } from '@/lib/formatMinutes'
import { hasSeveralHourTypes } from '@/lib/hourTypes'
import { cn } from '@/lib/utils'

interface HoursTotalsProps {
  /** Types dans l'ordre de la réponse serveur (`position`, puis création) ; jamais vide. */
  hourTypes: readonly HourType[]
  /** Un total par type (AD-5) ; un type sans total vaut 0. */
  totals: readonly HoursTypeTotal[]
  /**
   * `inherit` (défaut) : taille et couleur du conteneur (densité et variante
   * du `Banner` des avertissements). `lg` : chiffres mis en avant d'une carte
   * (Mon agenda, Mes heures) — grand chiffre seul, ou une ligne par type.
   */
  size?: 'inherit' | 'lg'
}

/**
 * Totaux d'heures par type (spécification § 7.2, D6) : une ligne « nom du
 * type — total » par type, zéros compris ; avec un seul type, le chiffre seul.
 * Jamais de total tous types confondus. Durées par `formatMinutes()`. Même
 * composant sur toutes les surfaces (P4).
 */
export function HoursTotals({ hourTypes, totals, size = 'inherit' }: HoursTotalsProps) {
  const minutesOf = (hourTypeId: string) => totals.find((t) => t.hourTypeId === hourTypeId)?.total.minutes ?? 0
  const lg = size === 'lg'

  if (!hasSeveralHourTypes(hourTypes)) {
    return (
      <p className={cn('font-semibold tabular-nums', lg && 'text-4xl')}>{formatMinutes(minutesOf(hourTypes[0].id))}</p>
    )
  }
  return (
    <dl className={lg ? 'space-y-2' : 'space-y-1'}>
      {hourTypes.map((type) => (
        <div key={type.id} className="flex items-baseline justify-between gap-3">
          <dt className={lg ? 'text-sm' : undefined}>{type.name}</dt>
          <dd className={cn('font-semibold tabular-nums', lg && 'text-2xl')}>{formatMinutes(minutesOf(type.id))}</dd>
        </div>
      ))}
    </dl>
  )
}
