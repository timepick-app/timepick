import { fr } from 'date-fns/locale'
import { formatOrgInstant } from '@/lib/orgTime'
import { formatSlotRange, isMultiDaySlot } from '@/lib/utils'
import type { Slot } from '@/types/slot'

/** Ce qui permet de reconnaître un créneau dans une confirmation. */
export type SlotIdentity = Pick<Slot, 'startTime' | 'endTime' | 'description'>

/** « mer. 6 janvier, 10:00 → 12:00 » ; sur plusieurs jours, « du … au … ». */
function slotWhen({ startTime, endTime }: SlotIdentity): string {
  const range = formatSlotRange(startTime, endTime)
  return isMultiDaySlot(startTime, endTime) ? range : `${formatOrgInstant(startTime, 'EEE d MMMM', { locale: fr })}, ${range}`
}

/** Rappel du créneau concerné, « Mer. 6 janvier, 10:00 → 12:00 · Buvette », dans une confirmation. */
export function SlotReminder({ slot }: { slot: SlotIdentity }) {
  const description = slot.description?.trim()
  return (
    <p className="font-medium text-foreground [overflow-wrap:anywhere]">
      <span className="inline-block first-letter:uppercase">{slotWhen(slot)}</span>
      {description && ` · ${description}`}
    </p>
  )
}
