import * as React from "react"
import { fr } from "date-fns/locale"
import { Calendar as CalendarIcon } from "lucide-react"
import type { Matcher } from "react-day-picker"

import { cn } from "@/lib/utils"
import { formatOrgDay, orgDayOf, orgDayPickerDate, orgToday, type OrgDay } from "@/lib/orgTime"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export interface DatePickerProps {
  /** Jour civil de l'organisation sélectionné (`null` = aucun). */
  value: OrgDay | null
  onChange: (day: OrgDay | null) => void
  placeholder?: string
  disabled?: boolean
  id?: string
  className?: string
  /** Bornes de sélection, incluses (jours hors plage désactivés dans la grille). */
  minDate?: OrgDay
  maxDate?: OrgDay
  /** `label` (chevrons, défaut) ou `dropdown` (sélecteurs mois/année). */
  captionLayout?: "label" | "dropdown"
  "aria-label"?: string
  "aria-invalid"?: boolean
  "aria-describedby"?: string
  "data-testid"?: string
}

function buildDisabledMatcher(minDate?: OrgDay, maxDate?: OrgDay): Matcher | undefined {
  const before = minDate ? orgDayPickerDate(minDate) : undefined
  const after = maxDate ? orgDayPickerDate(maxDate) : undefined
  if (before && after) return { before, after }
  if (before) return { before }
  if (after) return { after }
  return undefined
}

/**
 * DatePicker — sélecteur de date DS (modèle shadcn-admin) : `Button` outline +
 * `Popover` + `Calendar`. Contrôlé via `value: OrgDay | null` + `onChange` :
 * un jour civil de l'organisation, jamais un `Date` du navigateur (AD-6).
 * Remplace les `<input type="date">` natifs.
 */
export function DatePicker({
  value,
  onChange,
  placeholder = "Choisir une date",
  disabled,
  id,
  className,
  minDate,
  maxDate,
  captionLayout = "label",
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedby,
  "data-testid": dataTestid,
}: DatePickerProps) {
  const [open, setOpen] = React.useState(false)
  const selected = value ? orgDayPickerDate(value) : undefined
  let dropdownBounds = {}
  if (captionLayout === "dropdown") {
    const year = Number(orgToday().slice(0, 4))
    dropdownBounds = {
      startMonth: orgDayPickerDate(`${year - 5}-01-01` as OrgDay),
      endMonth: orgDayPickerDate(`${year + 5}-12-01` as OrgDay),
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          id={id}
          variant="outline"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedby}
          data-testid={dataTestid}
          className={cn(
            "w-full justify-start gap-2 font-normal",
            // Bordure d'erreur du Design System quand le champ est invalide (`aria-invalid`).
            "aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive",
            !value && "text-muted-foreground",
            className
          )}
        >
          <CalendarIcon className="h-4 w-4 shrink-0 opacity-70" />
          {value ? formatOrgDay(value, "d MMMM yyyy", { locale: fr }) : placeholder}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          onSelect={(date) => {
            onChange(date ? orgDayOf(date) : null)
            setOpen(false)
          }}
          defaultMonth={selected}
          disabled={buildDisabledMatcher(minDate, maxDate)}
          captionLayout={captionLayout}
          autoFocus
          {...dropdownBounds}
        />
      </PopoverContent>
    </Popover>
  )
}
