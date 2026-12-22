import { describe, it, expect } from 'vitest'
import { dataTableMeta } from '../data-table.meta'
import * as dataTable from '../data-table'

describe('dataTableMeta', () => {
  it('every documented part exists as a runtime export (drift guard)', () => {
    const exported = new Set(Object.keys(dataTable))
    const parts = dataTableMeta.extraAxes?.find((a) => a.name === 'Parties')
    parts!.items.forEach((item) => {
      expect(exported.has(item.name)).toBe(true)
    })
  })
})
