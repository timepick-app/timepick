import { describe, expect, it } from 'vitest'
import { ofName } from '../ofName'

describe('ofName', () => {
  it.each([
    ['Alice Martin', "d'Alice Martin"],
    ['Élodie', "d'Élodie"],
    ['œdipe', "d'œdipe"],
    ['Yves', "d'Yves"],
    ['Yann', 'de Yann'],
    ['Hassan', 'de Hassan'],
    ['Bruno Recette', 'de Bruno Recette'],
  ])('%s → %s', (name, expected) => {
    expect(ofName(name)).toBe(expected)
  })
})
