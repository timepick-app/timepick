import { describe, it, expect, beforeEach } from 'vitest'
import type { HourType } from '@timepick/shared'
import { setOrgTimezone } from '../orgTime'
import { firstFreeHourTypeColor, hourEntryRemovalText, reclassificationMessage, suggestHourTypeCode } from '../hourTypes'

/**
 * Même tableau de cas que le remplissage de la migration 051
 * (server, integration/hour-types.test.ts) : la règle est écrite deux fois,
 * en SQL et ici, et ces cas la fixent des deux côtés.
 */
describe('suggestHourTypeCode', () => {
  it('rejoue, type après type, les cas de la migration 051', () => {
    const taken = ['H'] // « Heures »
    const cases: [string, string][] = [
      ['Hebdo', 'E'],
      ['Habitat', 'A'],
      ['Échanges', 'É'],
      ['2025 !', '2'],
      ['!!', 'B'],
      ['Hé', 'HÉ'],
      ['ha', 'HA'],
    ]
    for (const [name, expected] of cases) {
      const code = suggestHourTypeCode(name, taken)
      expect([name, code]).toEqual([name, expected])
      taken.push(code)
    }
  })

  it('ignore la casse et les espaces de bord des codes pris', () => {
    expect(suggestHourTypeCode('Formation', [' f '])).toBe('O')
  })
})

describe('firstFreeHourTypeColor', () => {
  const type = (color: HourType['color']): HourType => ({ id: color, name: color, code: 'X', color, isDefault: false })

  it('première couleur de la série non utilisée ; couleurs personnalisées ignorées', () => {
    expect(firstFreeHourTypeColor([type('blue'), type('#a1b2c3'), type('green')])).toBe('amber')
  })

  it('toutes utilisées : la première', () => {
    const all = (['blue', 'amber', 'green', 'rose', 'violet', 'teal', 'orange', 'slate'] as const).map(type)
    expect(firstFreeHourTypeColor(all)).toBe('blue')
  })
})

describe('reclassificationMessage', () => {
  it('accorde au singulier sous 2h, sans élision : « du type … au type … »', () => {
    expect(reclassificationMessage(60, 'Heures', 'Associatives')).toBe(
      "1h réalisée passera du type Heures au type Associatives, dans tous les exercices.",
    )
    expect(reclassificationMessage(119, 'Lucratives', 'Heures')).toBe(
      '1h59 réalisée passera du type Lucratives au type Heures, dans tous les exercices.',
    )
    expect(reclassificationMessage(120, 'Lucratives', 'Associatives')).toBe(
      '2h réalisées passeront du type Lucratives au type Associatives, dans tous les exercices.',
    )
  })
})

describe('hourEntryRemovalText', () => {
  const types: HourType[] = [
    { id: 't-h', name: 'Heures', code: 'H', color: 'blue', isDefault: true },
    { id: 't-a', name: 'Associatives', code: 'A', color: 'amber', isDefault: false },
  ]
  const item = (durationMinutes: number) => ({ durationMinutes, hourTypeId: 't-a', startTime: '2025-06-18T08:00:00Z', endTime: '2025-06-18T10:00:00Z' })

  beforeEach(() => setOrgTimezone('Europe/Paris'))

  it('accorde au singulier sous 2h, pour le membre comme pour un administrateur', () => {
    expect(hourEntryRemovalText(item(90), types, null)).toBe("La déclaration du 18 juin 2025, 10:00–12:00 (1h30, Associatives) sera retirée de vos heures.")
    expect(hourEntryRemovalText(item(119), types, 'Camille Martin')).toBe(
      "La déclaration du 18 juin 2025, 10:00–12:00 (1h59, Associatives) sera retirée des heures de Camille Martin.",
    )
    expect(hourEntryRemovalText(item(120), types, null)).toBe("La déclaration du 18 juin 2025, 10:00–12:00 (2h, Associatives) sera retirée de vos heures.")
  })
})
