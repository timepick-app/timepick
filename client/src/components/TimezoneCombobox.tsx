import { useState } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import type { AllowedTimezone } from '@timepick/shared'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { timezoneLabel } from '@/lib/orgTime'
import { cn } from '@/lib/utils'

interface TimezoneComboboxProps {
  /** `id` du déclencheur, cible du `<Label htmlFor>`. */
  id: string
  /** Liste admise du serveur, seule source des choix. */
  timezones: AllowedTimezone[]
  value: string
  onChange: (timezone: string) => void
  disabled?: boolean
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}

/**
 * Choix du fuseau de l'organisation (Paramètres → Calendrier, assistant
 * d'installation) : déclencheur `role="combobox"` + Popover avec recherche
 * (cmdk). Chaque entrée affiche « identifiant — UTC±h » (FR79) ; la recherche
 * porte sur ce libellé, donc sur l'identifiant comme sur le décalage.
 */
export function TimezoneCombobox({
  id,
  timezones,
  value,
  onChange,
  disabled,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
}: TimezoneComboboxProps) {
  const [open, setOpen] = useState(false)
  const selected = timezones.find((entry) => entry.id === value)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          className="w-full justify-between px-3 font-normal text-field text-muted-foreground"
        >
          <span className="truncate">{selected ? timezoneLabel(selected) : value}</span>
          <ChevronsUpDown className="opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        {/* Entrée courante surlignée à l'ouverture : Entrée la confirme telle quelle. */}
        <Command label="Rechercher un fuseau" defaultValue={selected ? timezoneLabel(selected) : undefined}>
          <CommandInput placeholder="Rechercher un fuseau…" />
          <CommandList>
            <CommandEmpty>Aucun fuseau ne correspond à cette recherche.</CommandEmpty>
            <CommandGroup>
              {timezones.map((entry) => {
                const label = timezoneLabel(entry)
                return (
                  <CommandItem
                    key={entry.id}
                    value={label}
                    onSelect={() => {
                      onChange(entry.id)
                      setOpen(false)
                    }}
                    className="justify-between"
                  >
                    {label}
                    <Check
                      className={cn(entry.id === value ? 'opacity-100' : 'opacity-0')}
                      aria-hidden="true"
                    />
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
