import { describe, it, expect } from 'vitest'
import { toggleGroupMeta } from '../toggle-group.meta'
import { __toggleVariantKeys, __toggleSizeKeys } from '../toggle'

describe('toggleGroupMeta', () => {
  it('variants match the toggle variant keys (drift guard)', () => {
    const metaVariantNames = toggleGroupMeta.variants.map((v) => v.name)
    expect([...metaVariantNames].sort()).toEqual([...__toggleVariantKeys].sort())
  })

  it('sizes match the toggle size keys (drift guard)', () => {
    const metaSizeNames = toggleGroupMeta.sizes.map((s) => s.name)
    expect([...metaSizeNames].sort()).toEqual([...__toggleSizeKeys].sort())
  })
})
