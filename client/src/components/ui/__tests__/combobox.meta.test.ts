import { describe, it, expect } from 'vitest'
import { comboboxMeta } from '../combobox.meta'
import { __comboboxSizeKeys } from '../combobox'

describe('comboboxMeta', () => {
  it('sizes match the combobox size keys (drift guard)', () => {
    const metaSizeNames = comboboxMeta.sizes.map((s) => s.name)
    expect(metaSizeNames.sort()).toEqual([...__comboboxSizeKeys].sort())
  })
})
