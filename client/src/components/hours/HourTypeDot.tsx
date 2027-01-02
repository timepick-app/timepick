import type { HourType } from '@timepick/shared'
import { CategoryDot } from '@/components/ui/category-dot'
import { hasSeveralHourTypes } from '@/lib/hourTypes'

interface HourTypeDotProps {
  type: Pick<HourType, 'name' | 'code' | 'color'>
  /** Tous les types : avec un seul, aucune pastille n'est rendue (P2, AD-5). */
  types: readonly HourType[]
  /**
   * `dot` (défaut) : pastille à code (bloc de calendrier, légende). `badge` : nom
   * complet sur fond teinté, partout où le nom du type est écrit (liste, tableau,
   * option d'un choix) — jamais une pastille suivie du nom.
   */
  shape?: 'dot' | 'badge'
  /** Légende : le nom est écrit à côté, la pastille est masquée aux technologies d'assistance. */
  decorative?: boolean
  className?: string
}

/**
 * Rendu unique d'un type d'heures (AD-12) : pastille à code dans le calendrier
 * et sa légende, badge au nom complet dans les listes, tableaux et choix de
 * type. Étiquette accessible et infobulle de la pastille = nom du type.
 */
export function HourTypeDot({ type, types, shape, decorative, className }: HourTypeDotProps) {
  if (!hasSeveralHourTypes(types)) return null
  return <CategoryDot color={type.color} code={type.code} label={type.name} shape={shape} decorative={decorative} className={className} />
}
