import { describe, it, expect } from 'vitest'
import { HOUR_TYPE_COLORS } from '@timepick/shared'
import { categoryDotMeta } from '../category-dot.meta'
import { __categoryDotShapeKeys, categoryColorLabels } from '../category-dot'

describe('categoryDotMeta', () => {
  it('declares the correct top-level fields', () => {
    expect(categoryDotMeta.name).toBe('CategoryDot')
    expect(categoryDotMeta.importPath).toBe('@/components/ui/category-dot')
  })

  it('variants list the series of @timepick/shared, in order (drift guard)', () => {
    expect(categoryDotMeta.variants.map((v) => v.name)).toEqual([...HOUR_TYPE_COLORS])
  })

  it('the primitive names exactly the series colors (drift guard)', () => {
    expect(Object.keys(categoryColorLabels)).toEqual([...HOUR_TYPE_COLORS])
  })

  it('each variant names its color as the primitive does', () => {
    for (const variant of categoryDotMeta.variants) {
      expect(variant.description).toMatch(new RegExp(`^${categoryColorLabels[variant.name as keyof typeof categoryColorLabels]} — `))
    }
  })

  it('shape axis matches the shape keys (drift guard)', () => {
    const axis = categoryDotMeta.extraAxes?.find((a) => a.name === 'shape')
    expect(axis?.items.map((i) => i.name).sort()).toEqual([...__categoryDotShapeKeys].sort())
  })

  it('has at least one guideline and one example', () => {
    expect(categoryDotMeta.guidelines.length).toBeGreaterThan(0)
    expect(categoryDotMeta.examples.length).toBeGreaterThan(0)
  })
})
