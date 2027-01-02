import { type MouseEvent, type ReactNode } from "react"
import { type Table as TanstackTable, flexRender } from "@tanstack/react-table"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

interface DataTableContentProps<TData> {
  table: TanstackTable<TData>
  /** Nombre de colonnes, pour le colSpan des lignes pleine largeur. */
  columnCount: number
  isLoading?: boolean
  skeletonRows?: number
  /** Message d'erreur ; s'il est défini, il prime sur le chargement et le vide. */
  error?: ReactNode
  /** Action de réessai affichée sous le message d'erreur. */
  onRetry?: () => void
  emptyMessage?: ReactNode
  /** Active la ligne au double-clic souris (row.original). undefined = inactif. Ignoré depuis un contrôle interactif. */
  onRowActivate?: (row: TData) => void
  /**
   * Active la ligne au clic simple (row.original). Raccourci souris : la ligne
   * doit aussi porter un contrôle focalisable faisant la même chose (clavier).
   * Ignoré depuis un contrôle interactif.
   */
  onRowClick?: (row: TData) => void
}

/** État de tri (`column.getIsSorted()`) annoncé par l'en-tête (`aria-sort`). */
const ARIA_SORT = { asc: "ascending", desc: "descending", false: "none" } as const

/** Clic venu d'un contrôle de la ligne (case, menu, lien) : il garde son propre rôle. */
const fromControl = (target: EventTarget) =>
  (target as HTMLElement).closest('button, a, input, select, textarea, label, [role="checkbox"], [role="combobox"], [role="option"], [role="menuitem"]') !== null

/** Case à cocher d'une colonne de sélection : enfant direct de sa cellule. */
const cellCheckbox = (target: EventTarget) =>
  (target as HTMLElement).closest('td, th')?.querySelector<HTMLElement>(':scope > [role="checkbox"]') ?? null

/**
 * Toute la cellule coche : la case ne fait que 16 px, et un doigt posé à côté
 * ouvrirait la ligne au lieu de la sélectionner.
 */
const toggleCellCheckbox = (event: MouseEvent<HTMLTableCellElement>) => {
  const checkbox = cellCheckbox(event.target)
  if (!checkbox || checkbox.contains(event.target as Node)) return
  event.stopPropagation()
  checkbox.click()
}

/**
 * Corps de table partagé (en-têtes + lignes) avec états erreur / chargement /
 * vide. Mutualisé entre le DataTable client (design system) et les tableaux en
 * mode serveur (ex. UsersDataTable). N'inclut pas le conteneur bordé : chaque
 * consommateur l'enveloppe selon son contexte.
 */
export function DataTableContent<TData>({
  table,
  columnCount,
  isLoading = false,
  skeletonRows = 5,
  error,
  onRetry,
  emptyMessage = "Aucun résultat.",
  onRowActivate,
  onRowClick,
}: DataTableContentProps<TData>) {
  return (
    <Table>
      <TableHeader>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id}>
            {headerGroup.headers.map((header) => (
              <TableHead
                key={header.id}
                colSpan={header.colSpan}
                aria-sort={header.column.getCanSort() ? ARIA_SORT[`${header.column.getIsSorted()}`] : undefined}
                className={cn(header.column.columnDef.meta?.className)}
                onClick={toggleCellCheckbox}
              >
                {header.isPlaceholder
                  ? null
                  : flexRender(
                      header.column.columnDef.header,
                      header.getContext()
                    )}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {error ? (
          <TableRow>
            <TableCell colSpan={columnCount} className="h-24 text-center">
              <div className="flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
                <span>{error}</span>
                {onRetry && (
                  <Button variant="outline" size="sm" onClick={onRetry}>
                    Réessayer
                  </Button>
                )}
              </div>
            </TableCell>
          </TableRow>
        ) : isLoading ? (
          Array.from({ length: skeletonRows }).map((_, index) => (
            <TableRow key={`skeleton-${index}`}>
              {table.getVisibleLeafColumns().map((column) => (
                <TableCell
                  key={column.id}
                  className={cn(column.columnDef.meta?.className)}
                >
                  <Skeleton className="h-5 w-full" />
                </TableCell>
              ))}
            </TableRow>
          ))
        ) : table.getRowModel().rows.length ? (
          table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              data-state={row.getIsSelected() && "selected"}
              className={cn(onRowActivate && "cursor-cell", onRowClick && "cursor-pointer")}
              onDoubleClick={
                onRowActivate
                  ? (event) => {
                      // Ignore le double-clic depuis un contrôle interactif (checkbox et sa cellule, menu).
                      if ((event.target as HTMLElement).closest('button, a') || cellCheckbox(event.target)) return
                      onRowActivate(row.original)
                    }
                  : undefined
              }
              onClick={
                onRowClick
                  ? (event) => {
                      // React fait remonter ici les clics d'un menu ou d'une fenêtre ouverts
                      // depuis la ligne, rendus ailleurs dans la page. Une sélection de
                      // texte (copier un email) n'est pas non plus une ouverture.
                      if (!event.currentTarget.contains(event.target as Node) || fromControl(event.target)) return
                      if (window.getSelection()?.type === "Range") return
                      onRowClick(row.original)
                    }
                  : undefined
              }
            >
              {row.getVisibleCells().map((cell) => (
                <TableCell
                  key={cell.id}
                  className={cn(cell.column.columnDef.meta?.className)}
                  onClick={toggleCellCheckbox}
                >
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))
        ) : (
          <TableRow>
            <TableCell
              colSpan={columnCount}
              className="h-24 text-center text-muted-foreground"
            >
              {emptyMessage}
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  )
}
