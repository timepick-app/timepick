import { describe, it, expect } from 'vitest'
import { badgeMeta } from '../badge.meta'
import { __badgeVariantKeys, __badgeSizeKeys, __badgeAppearanceKeys } from '../badge'

describe('badgeMeta', () => {
  it('variants match the variantStyles record (drift guard)', () => {
    expect(badgeMeta.variants.map(v => v.name).sort()).toEqual([...__badgeVariantKeys].sort())
  })

  it('sizes match the sizeStyles record (drift guard)', () => {
    expect(badgeMeta.sizes.map(s => s.name).sort()).toEqual([...__badgeSizeKeys].sort())
  })

  it('appearance axis matches the appearance keys (drift guard)', () => {
    const axis = badgeMeta.extraAxes?.find((a) => a.name === 'appearance')
    expect(axis?.items.map((i) => i.name).sort()).toEqual([...__badgeAppearanceKeys].sort())
  })
})
