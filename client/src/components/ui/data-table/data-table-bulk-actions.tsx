import { useEffect, useRef, type ReactNode } from "react"
import type { Table } from "@tanstack/react-table"
import { X } from "lucide-react"

import { counted } from "@/lib/counted"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"

interface DataTableBulkActionsProps<TData> {
  table: Table<TData>
  /** Entité au singulier (« membre ») : la barre accorde « 2 membres sélectionnés ». */
  entityName?: string
  /** Nom féminin : « 2 déclarations sélectionnées ». */
  feminine?: boolean
  /** Boutons d'actions groupées injectés par le consommateur. */
  children?: ReactNode
  className?: string
}

/**
 * Barre flottante d'actions groupées. Invisible tant qu'aucune ligne n'est
 * sélectionnée. `Échap` désélectionne tout. Sous `sm`, les actions passent sur
 * leur propre rangée : libellés entiers, et « Désélectionner » toujours à portée.
 * Une réserve de même hauteur, dans le flux, permet de faire défiler la
 * pagination au-dessus de la barre.
 */
export function DataTableBulkActions<TData>({
  table,
  entityName = "élément",
  feminine = false,
  children,
  className,
}: DataTableBulkActionsProps<TData>) {
  const selectedCount = table.getFilteredSelectedRowModel().rows.length
  const barRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLElement | null>(null)

  // La barre disparaît avec la sélection : le focus qu'elle portait revient au
  // tableau, sur la case « tout sélectionner ».
  useEffect(() => {
    if (selectedCount > 0) {
      containerRef.current = barRef.current?.parentElement ?? null
      return
    }
    const container = containerRef.current
    containerRef.current = null
    if (container && document.activeElement === document.body) {
      container.querySelector<HTMLElement>('thead [role="checkbox"]')?.focus({ preventScroll: true })
    }
  }, [selectedCount])

  useEffect(() => {
    if (selectedCount === 0) return
    const onKeyDown = (event: KeyboardEvent) => {
      // Déjà consommé par une fenêtre ou une liste ouverte depuis la barre.
      if (event.key === "Escape" && !event.defaultPrevented) table.resetRowSelection()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [selectedCount, table])

  if (selectedCount === 0) return null
  const selected = feminine ? "sélectionnée" : "sélectionné"

  return (
    <>
      <div aria-hidden="true" className="h-16 max-sm:h-28" />
      <div
        ref={barRef}
        role="toolbar"
        aria-label="Actions groupées"
        aria-orientation="horizontal"
        className={cn(
          "fixed inset-x-0 bottom-6 z-50 mx-auto flex w-fit max-w-[calc(100vw-2rem)] items-center gap-2 rounded-lg border bg-card px-3 max-sm:w-auto max-sm:flex-wrap max-sm:inset-x-4 py-2 text-card-foreground shadow-lg",
          className
        )}
      >
        <span aria-live="polite" className="whitespace-nowrap text-sm font-medium max-sm:flex-1">
          {counted(selectedCount, `${entityName} ${selected}`, `${entityName}s ${selected}s`)}
        </span>
        {/* Avant les actions à toutes les largeurs : l'ordre du clavier est celui de l'écran. */}
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => table.resetRowSelection()}
          aria-label="Désélectionner tout"
        >
          <X className="h-4 w-4" />
        </Button>
        <Separator orientation="vertical" className="h-5 max-sm:hidden" />
        <div className="flex items-center gap-2 max-sm:basis-full max-sm:[&>button]:flex-1">{children}</div>
      </div>
    </>
  )
}
