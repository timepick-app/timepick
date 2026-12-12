import { describe, it, expect } from 'vitest'
import { comboboxMeta } from '../combobox.meta'
import { __comboboxSizeKeys } from '../combobox'

describe('comboboxMeta', () => {
  it('declares the correct top-level fields', () => {
    expect(comboboxMeta.name).toBe('Combobox')
    expect(comboboxMeta.importPath).toBe('@/components/ui/combobox')
  })

  it('sizes match the combobox size keys (drift guard)', () => {
    const metaSizeNames = comboboxMeta.sizes.map((s) => s.name)
    expect(metaSizeNames.sort()).toEqual([...__comboboxSizeKeys].sort())
  })

  it('guidelines all have rule, correct, and wrong examples', () => {
    expect(comboboxMeta.guidelines.length).toBeGreaterThan(0)
    comboboxMeta.guidelines.forEach((g) => {
      expect(g.rule.length).toBeGreaterThan(0)
      expect(g.correct.length).toBeGreaterThan(0)
      expect(g.wrong.length).toBeGreaterThan(0)
    })
  })

  it('antiPatterns and examples are documented', () => {
    expect(comboboxMeta.antiPatterns.length).toBeGreaterThan(0)
    expect(comboboxMeta.examples.length).toBeGreaterThan(0)
  })
})
