import { describe, it, expect } from 'vitest'
import { inputMeta } from '../input.meta'
import { __inputSizeKeys } from '../input'

describe('inputMeta', () => {
  it('sizes match the input size keys (drift guard)', () => {
    const metaSizeNames = inputMeta.sizes.map((s) => s.name)
    expect(metaSizeNames.sort()).toEqual([...__inputSizeKeys].sort())
  })
})
