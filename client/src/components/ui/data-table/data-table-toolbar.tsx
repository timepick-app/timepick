import type { ReactNode } from "react"
import type { Table } from "@tanstack/react-table"

import { DataTableFacetedFilter } from "./data-table-faceted-filter"
import { DataTableSearch } from "./data-table-search"
import { DataTableViewOptions } from "./data-table-view-options"
import type { DataTableFacetedFilterConfig } from "./types"

interface DataTableToolbarProps<TData> {
  table: Table<TData>
  /** Si défini, la recherche filtre cette colonne ; sinon, filtre global. */
  searchColumnId?: string
  searchPlaceholder?: string
  facetedFilters?: DataTableFacetedFilterConfig[]
  /** Actions additionnelles à droite (Export, Nouveau…). */
  actions?: ReactNode
}

export function DataTableToolbar<TData>({
  table,
  searchColumnId,
  searchPlaceholder = "Rechercher…",
  facetedFilters = [],
  actions,
}: DataTableToolbarProps<TData>) {
  const searchValue = searchColumnId
    ? ((table.getColumn(searchColumnId)?.getFilterValue() as string) ?? "")
    : ((table.getState().globalFilter as string) ?? "")

  const setSearchValue = (value: string) => {
    if (searchColumnId) {
      table.getColumn(searchColumnId)?.setFilterValue(value)
    } else {
      table.setGlobalFilter(value)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <DataTableSearch
        placeholder={searchPlaceholder}
        value={searchValue}
        onValueChange={setSearchValue}
        className="w-full sm:w-auto sm:max-w-[260px] sm:flex-[1_1_180px]"
      />
      {facetedFilters.map((filter) => {
        const column = table.getColumn(filter.columnId)
        if (!column) return null
        return (
          <DataTableFacetedFilter
            key={filter.columnId}
            column={column}
            title={filter.title}
            options={filter.options}
          />
        )
      })}
      <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
        {actions}
        <DataTableViewOptions table={table} />
      </div>
    </div>
  )
}
