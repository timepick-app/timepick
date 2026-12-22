import { describe, it, expect } from 'vitest'
import { sidebarMeta } from '../sidebar.meta'

describe('sidebarMeta', () => {
  it('documents the pitfalls hit in practice (min-w-0, SheetTitle)', () => {
    const haystack = JSON.stringify(sidebarMeta)
    expect(haystack).toMatch(/min-w-0/)
    expect(haystack).toMatch(/SheetTitle/)
  })
})
