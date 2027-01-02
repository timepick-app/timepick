import type { HourEntryStatus } from '@timepick/shared'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { HOUR_ENTRY_STATUS_LABELS } from '@/lib/hourTypes'

const VARIANTS: Record<HourEntryStatus, BadgeVariant> = { pending: 'warning', rejected: 'error', validated: 'success' }

/** Statut d'une heure déclarée, même couleur et même mot sur tous les écrans. */
export function HourEntryStatusBadge({ status }: { status: HourEntryStatus }) {
  return (
    <Badge variant={VARIANTS[status]} appearance="soft">
      {HOUR_ENTRY_STATUS_LABELS[status]}
    </Badge>
  )
}
