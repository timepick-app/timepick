import { useImperativeHandle, useRef, type Ref } from "react"
import { Search, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

interface DataTableSearchProps {
  value: string
  onValueChange: (value: string) => void
  placeholder: string
  /** Nom accessible ; le texte d'invite par défaut. */
  label?: string
  /** Loupe en tête du champ. */
  withIcon?: boolean
  inputRef?: Ref<HTMLInputElement>
  /** Largeur du champ. */
  className?: string
}

/**
 * Champ de recherche d'un tableau, avec son unique commande d'effacement : la
 * croix native (absente de Firefox) est masquée. Effacer rend le focus au champ.
 */
export function DataTableSearch({ value, onValueChange, placeholder, label, withIcon = false, inputRef, className }: DataTableSearchProps) {
  const ref = useRef<HTMLInputElement>(null)
  useImperativeHandle(inputRef, () => ref.current!, [])
  return (
    <div className={cn("relative", className)}>
      {withIcon && (
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      )}
      <Input
        ref={ref}
        type="search"
        size="sm"
        className={cn("text-ellipsis [&::-webkit-search-cancel-button]:hidden", value && "pr-9", withIcon && "pl-9")}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        autoComplete="off"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      />
      {value && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => {
            onValueChange("")
            ref.current?.focus()
          }}
          className="absolute right-1.5 top-1/2 h-6 w-6 -translate-y-1/2 text-muted-foreground"
          aria-label="Effacer la recherche"
        >
          <X className="h-4 w-4" />
        </Button>
      )}
    </div>
  )
}
