import { describe, it, expect } from 'vitest'
import { hourBlockMeta } from '../hour-block.meta'
import { __hourBlockKindKeys } from '../hour-block'

describe('hourBlockMeta', () => {
  it('declares the correct top-level fields', () => {
    expect(hourBlockMeta.name).toBe('HourBlock')
    expect(hourBlockMeta.importPath).toBe('@/components/ui/hour-block')
  })

  it('variants match the kind keys (drift guard)', () => {
    expect(hourBlockMeta.variants.map((v) => v.name).sort()).toEqual([...__hourBlockKindKeys].sort())
  })

  it('has at least one guideline and one example', () => {
    expect(hourBlockMeta.guidelines.length).toBeGreaterThan(0)
    expect(hourBlockMeta.examples.length).toBeGreaterThan(0)
  })
})
