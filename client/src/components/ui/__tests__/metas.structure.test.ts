import { describe, it, expect } from 'vitest'
import type { ComponentMeta } from '../_meta/types'

// Même auto-découverte que scripts/generate-ds-manifest.js ; `_global.meta.ts`
// (GlobalConventions) a une autre forme et est couvert par `_global.meta.test.ts`.
const modules = import.meta.glob<Record<string, unknown>>('../*.meta.ts', { eager: true })

const metas = Object.entries(modules)
  .filter(([path]) => !path.endsWith('/_global.meta.ts'))
  .map(([path, mod]) => {
    const meta = Object.values(mod).find(
      (v): v is ComponentMeta => typeof v === 'object' && v !== null && 'importPath' in v,
    )
    return [path.replace('../', ''), meta] as const
  })

const nonEmpty = (s: unknown) => typeof s === 'string' && s.length > 0

describe('*.meta.ts structure', () => {
  it('discovers the component metas', () => {
    expect(metas.length).toBeGreaterThan(0)
  })

  it.each(metas)('%s respects the ComponentMeta invariants', (_file, meta) => {
    expect(meta).toBeDefined()
    const m = meta!
    expect(nonEmpty(m.name)).toBe(true)
    expect(m.importPath).toMatch(/^@\/components\//)
    expect(nonEmpty(m.summary)).toBe(true)

    // antiPatterns peut être vide (ex. tooltip) : seules ses entrées sont vérifiées.
    expect(m.guidelines.length).toBeGreaterThan(0)
    expect(m.examples.length).toBeGreaterThan(0)

    for (const g of m.guidelines) {
      expect(nonEmpty(g.rule) && nonEmpty(g.correct) && nonEmpty(g.wrong)).toBe(true)
    }
    for (const ap of m.antiPatterns) {
      expect(nonEmpty(ap.title) && nonEmpty(ap.description)).toBe(true)
    }
    for (const ex of m.examples) {
      expect(nonEmpty(ex.label) && nonEmpty(ex.code)).toBe(true)
    }
  })
})
