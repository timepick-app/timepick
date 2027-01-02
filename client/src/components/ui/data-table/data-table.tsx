import { useLayoutEffect, useState, type ReactNode } from "react"
import {
  type ColumnDef,
  type ColumnFiltersState,
  type InitialTableState,
  type RowSelectionState,
  type SortingState,
  type Table as TanstackTable,
  type VisibilityState,
  getCoreRowModel,
  getFacetedRowModel,
  getFacetedUniqueValues,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table"

import { DataTableContent } from "./data-table-content"
import { DataTablePagination } from "./data-table-pagination"
import { DataTableToolbar } from "./data-table-toolbar"
import type { DataTableFacetedFilterConfig } from "./types"

interface DataTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[]
  data: TData[]
  /** Si défini, la recherche filtre cette colonne ; sinon, filtre global. */
  searchColumnId?: string
  searchPlaceholder?: string
  facetedFilters?: DataTableFacetedFilterConfig[]
  /** Actions de la barre d'outils, à droite (Export, Nouveau…). */
  toolbarActions?: ReactNode
  /** Rendu de la barre flottante d'actions groupées (reçoit l'instance table). */
  renderBulkActions?: (table: TanstackTable<TData>) => ReactNode
  /** Identité de ligne stable (recommandé pour la sélection). */
  getRowId?: (originalRow: TData, index: number) => string
  initialState?: InitialTableState
  emptyMessage?: string
  pageSizeOptions?: number[]
  /**
   * Clic simple sur une ligne (hors contrôles). Raccourci souris seulement :
   * une cellule porte un bouton focalisable qui fait la même chose (clavier).
   */
  onRowClick?: (row: TData) => void
}

/**
 * DataTable client : tri / filtres / facettes / pagination / sélection gérés
 * côté client par TanStack Table. Pour un mode serveur (pagination/recherche
 * pilotées par l'API), composer directement les parties génériques exportées
 * (`DataTableToolbar`, `DataTablePagination`, …) autour d'un `useReactTable`
 * configuré en mode manuel.
 */
export function DataTable<TData, TValue>({
  columns,
  data,
  searchColumnId,
  searchPlaceholder,
  facetedFilters,
  toolbarActions,
  renderBulkActions,
  getRowId,
  initialState,
  emptyMessage = "Aucun résultat.",
  pageSizeOptions,
  onRowClick,
}: DataTableProps<TData, TValue>) {
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(initialState?.columnVisibility ?? {})
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([])
  const [sorting, setSorting] = useState<SortingState>([])
  const [globalFilter, setGlobalFilter] = useState("")

  const table = useReactTable({
    data,
    columns,
    state: {
      sorting,
      columnVisibility,
      rowSelection,
      columnFilters,
      globalFilter,
    },
    initialState,
    getRowId,
    enableRowSelection: true,
    // Une relecture des données garde la page affichée ; seuls un tri, un filtre
    // ou une recherche ramènent à la première.
    autoResetPageIndex: false,
    onRowSelectionChange: setRowSelection,
    onSortingChange: (updater) => {
      setSorting(updater)
      table.setPageIndex(0)
    },
    onColumnFiltersChange: (updater) => {
      setColumnFilters(updater)
      table.setPageIndex(0)
    },
    onColumnVisibilityChange: setColumnVisibility,
    onGlobalFilterChange: (updater) => {
      setGlobalFilter(updater)
      table.setPageIndex(0)
    },
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFacetedRowModel: getFacetedRowModel(),
    getFacetedUniqueValues: getFacetedUniqueValues(),
  })

  // La page affichée a pu se vider (dernières lignes retirées) : retour à la dernière page restante.
  const { pageIndex } = table.getState().pagination
  const lastPageIndex = Math.max(0, table.getPageCount() - 1)
  useLayoutEffect(() => {
    if (pageIndex > lastPageIndex) table.setPageIndex(lastPageIndex)
  }, [table, pageIndex, lastPageIndex])

  return (
    <div className="space-y-4">
      <DataTableToolbar
        table={table}
        searchColumnId={searchColumnId}
        searchPlaceholder={searchPlaceholder}
        facetedFilters={facetedFilters}
        actions={toolbarActions}
      />
      <div className="rounded-lg border">
        <DataTableContent
          table={table}
          columnCount={columns.length}
          emptyMessage={emptyMessage}
          onRowClick={onRowClick}
        />
      </div>
      <DataTablePagination table={table} pageSizeOptions={pageSizeOptions} />
      {renderBulkActions?.(table)}
    </div>
  )
}
