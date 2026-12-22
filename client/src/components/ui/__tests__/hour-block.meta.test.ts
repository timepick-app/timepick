import { describe, it, expect } from 'vitest'
import { hourBlockMeta } from '../hour-block.meta'
import { __hourBlockKindKeys } from '../hour-block'

describe('hourBlockMeta', () => {
  it('variants match the kind keys (drift guard)', () => {
    expect(hourBlockMeta.variants.map((v) => v.name).sort()).toEqual([...__hourBlockKindKeys].sort())
  })
})
