import * as React from "react"
import { fr } from "date-fns/locale"
import { Calendar as CalendarIcon } from "lucide-react"
import type { Matcher } from "react-day-picker"

import { cn } from "@/lib/utils"
import {
  formatOrgDay,
  orgDayOf,
  orgDayPickerDate,
  orgToday,
  type OrgDay,
  type OrgDayTime,
} from "@/lib/orgTime"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { TimeColumns } from "@/components/ui/time-picker"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export interface DateTimePickerProps {
  /** Jour + heure murale `HH:mm` de l'organisation (`null` = aucune). */
  value: OrgDayTime | null
  onChange: (value: OrgDayTime | null) => void
  placeholder?: string
  disabled?: boolean
  id?: string
  className?: string
  /** Jours antérieurs à ce jour de l'organisation désactivés dans la grille. */
  minDate?: OrgDay
  "aria-label"?: string
  "aria-invalid"?: boolean
  "aria-describedby"?: string
  "data-testid"?: string
  /** Format de date compact (mois abrégé) pour les contextes étroits (2 colonnes). */
  compact?: boolean
}

/**
 * DateTimePicker — variante combinée date + heure dans un SEUL popover
 * (`Calendar` + `TimePicker` séparés par une bordure). Modèle shadcn officiel
 * (`date-picker-time` : Calendar + `<input type="time">`). Contrôlé via
 * `value: OrgDayTime | null` (jour + `HH:mm` de l'organisation, AD-6) +
 * `onChange` ; la conversion en instant revient au formulaire
 * (`orgInstantOf`). Remplace les `<input type="datetime-local">`.
 */
export function DateTimePicker({
  value,
  onChange,
  placeholder = "Choisir date et heure",
  disabled,
  id,
  className,
  minDate,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedby,
  "data-testid": dataTestid,
  compact = false,
}: DateTimePickerProps) {
  const [open, setOpen] = React.useState(false)
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  // Dans un Dialog (scroll-lock react-remove-scroll), porter le popover DANS le
  // dialog pour que les colonnes d'heure restent défilables (molette + tactile).
  const [container, setContainer] = React.useState<HTMLElement | null>(null)
  const timeValue = value?.time ?? "00:00"
  const selected = value ? orgDayPickerDate(value.day) : undefined
  const disabledMatcher: Matcher | undefined = minDate ? { before: orgDayPickerDate(minDate) } : undefined

  const handleDateSelect = (date: Date | undefined) => {
    if (!date) {
      onChange(null)
      return
    }
    onChange({ day: orgDayOf(date), time: timeValue })
  }

  const handleTimeChange = (time: string) => {
    onChange({ day: value?.day ?? orgToday(), time })
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setContainer((triggerRef.current?.closest('[role="dialog"]') as HTMLElement | null) ?? null)
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          id={id}
          variant="outline"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedby}
          data-testid={dataTestid}
          className={cn(
            "w-full min-w-0 justify-start gap-2 font-normal",
            !value && "text-muted-foreground",
            className
          )}
        >
          <CalendarIcon className="h-4 w-4 shrink-0 opacity-70" />
          <span className="truncate">
            {value
              ? `${formatOrgDay(value.day, compact ? "d MMM yyyy" : "d MMMM yyyy", { locale: fr })} à ${value.time}`
              : placeholder}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start" container={container}>
        <div className="flex divide-x">
          <Calendar
            mode="single"
            selected={selected}
            onSelect={handleDateSelect}
            defaultMonth={selected}
            disabled={disabledMatcher}
            autoFocus
          />
          {/* Colonnes serrées : à côté du calendrier, l'ensemble doit tenir dans 390 px. */}
          <TimeColumns
            value={value?.time ?? ""}
            onChange={handleTimeChange}
            disabled={disabled}
            className="gap-1 [&_[role=listbox]]:[scrollbar-gutter:auto]"
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}
