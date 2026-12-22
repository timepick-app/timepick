import { describe, it, expect } from 'vitest'
import { formatFullName } from '../formatFullName'

describe('formatFullName', () => {
  it.each([
    ['compose « Prénom Nom » quand les deux sont fournis', 'Jean', 'Dupont', 'Jean Dupont'],
    ['rend le prénom seul pour un mononyme (lastName null)', 'Madonna', null, 'Madonna'],
    ['rend le prénom seul pour un mononyme (lastName vide)', 'Madonna', '', 'Madonna'],
    ["ne laisse pas d'espace de fin quand lastName est undefined", 'Madonna', undefined, 'Madonna'],
    ['préserve les noms composés', 'Jean-Pierre', 'Martin', 'Jean-Pierre Martin'],
    ['préserve les accents', 'Élodie', 'Lefèvre', 'Élodie Lefèvre'],
    ['détrime les espaces parasites des deux champs', '  Jean  ', '  Dupont  ', 'Jean Dupont'],
    ['rend le prénom seul si le nom est uniquement des espaces', 'Jean', '   ', 'Jean'],
    ['rend une chaîne vide si les deux champs sont uniquement des espaces', '   ', '   ', ''],
    ['retombe sur le nom seul si le prénom est absent (cas dégradé)', null, 'Dupont', 'Dupont'],
  ])('%s', (_label, firstName, lastName, expected) => {
    expect(formatFullName(firstName, lastName)).toBe(expected)
  })

  it('ne rend jamais « undefined » ni « null »', () => {
    const result = formatFullName(undefined, undefined)
    expect(result).toBe('')
    expect(result).not.toContain('undefined')
    expect(result).not.toContain('null')
  })
})
