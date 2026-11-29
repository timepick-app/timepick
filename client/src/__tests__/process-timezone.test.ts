import { describe, expect, it } from 'vitest'

// Garde du fuseau imposé par vitest.config.ts : si l'affectation disparaît ou
// cesse d'atteindre les workers, la suite retombe sur le fuseau du poste (souvent
// celui de l'organisation) et les tests de fuseau redeviennent verts par
// coïncidence.
describe('fuseau du process de test', () => {
  it('est America/New_York, différent du fuseau par défaut de l’organisation', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('America/New_York')
    // Mesure effective, pas seulement le nom résolu : 15 janvier → UTC−5.
    expect(new Date('2026-01-15T12:00:00Z').getTimezoneOffset()).toBe(300)
  })
})
