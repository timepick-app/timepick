import { fr } from 'date-fns/locale'
import { formatOrgInstant } from '@/lib/orgTime'

/** Date et heure de l'organisation, notation des écrans (« 18/12/2026 10:42 »). */
export function formatFeedbackInstant(instant: string): string {
  return formatOrgInstant(instant, 'dd/MM/yyyy HH:mm', { locale: fr })
}
