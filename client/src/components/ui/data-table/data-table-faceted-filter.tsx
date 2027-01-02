import { useRef } from "react"
import type { Column } from "@tanstack/react-table"
import { Check, PlusCircle, X } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import type { DataTableFacetOption } from "./types"

interface DataTableFacetedFilterProps<TData, TValue> {
  column?: Column<TData, TValue>
  title: string
  options: DataTableFacetOption[]
}

export function DataTableFacetedFilter<TData, TValue>({
  column,
  title,
  options,
}: DataTableFacetedFilterProps<TData, TValue>) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const facets = column?.getFacetedUniqueValues()
  const selectedValues = new Set(column?.getFilterValue() as string[])
  const selected = options.filter((option) => selectedValues.has(option.value))
  // Tout cocher revient à ne rien filtrer.
  const selectedLabel =
    selected.length === options.length ? "Tous" : selected.map((option) => option.label).join(", ")

  return (
    <Popover>
      {/* Large comme son texte, servi avant la recherche quand la place manque ; au-delà, la fin des noms se coupe. */}
      <div className="relative flex min-w-0 max-w-full sm:max-w-max sm:flex-[1000_1_140px]">
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            variant="outline"
            size="sm"
            className={cn("w-full min-w-0 justify-start border-dashed", selectedLabel && "pr-9")}
          >
            <PlusCircle className="h-4 w-4" />
            {selectedLabel ? (
              <span className="truncate">
                {title} : <span className="font-normal">{selectedLabel}</span>
              </span>
            ) : (
              title
            )}
          </Button>
        </PopoverTrigger>
        {selectedLabel && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => {
              column?.setFilterValue(undefined)
              triggerRef.current?.focus()
            }}
            className="absolute right-1.5 top-1/2 h-6 w-6 -translate-y-1/2 text-muted-foreground"
            aria-label={`Effacer le filtre ${title}`}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
      <PopoverContent className="w-[200px] p-0" align="start">
        <Command>
          <CommandInput placeholder={title} />
          <CommandList>
            <CommandEmpty>Aucun résultat.</CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const isSelected = selectedValues.has(option.value)
                return (
                  <CommandItem
                    key={option.value}
                    onSelect={() => {
                      if (isSelected) {
                        selectedValues.delete(option.value)
                      } else {
                        selectedValues.add(option.value)
                      }
                      const filterValues = Array.from(selectedValues)
                      column?.setFilterValue(
                        filterValues.length ? filterValues : undefined
                      )
                    }}
                  >
                    <div
                      className={cn(
                        "mr-2 flex h-4 w-4 items-center justify-center rounded-sm border border-primary",
                        isSelected
                          ? "bg-primary text-primary-foreground"
                          : "opacity-50 [&_svg]:invisible"
                      )}
                    >
                      <Check className="h-4 w-4" />
                    </div>
                    {option.icon && (
                      <option.icon className="mr-2 h-4 w-4 text-muted-foreground" />
                    )}
                    <span>{option.label}</span>
                    {facets?.get(option.value) && (
                      <span className="ml-auto flex h-4 w-4 items-center justify-center font-mono text-xs">
                        {facets.get(option.value)}
                      </span>
                    )}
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
