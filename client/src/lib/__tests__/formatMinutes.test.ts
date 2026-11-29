import { describe, expect, it } from 'vitest'
import { formatMinutes } from '../formatMinutes'

describe('formatMinutes', () => {
  it.each([
    [0, '0 h'],
    [45, '0 h 45'],
    [60, '1 h'],
    [65, '1 h 05'],
    [750, '12 h 30'],
    // 38,1666… h : jamais « 38,17 h » ni « 38 h 10 » arrondi depuis les heures décimales.
    [2290, '38 h 10'],
    [6000, '100 h'],
  ])('%i min → « %s »', (minutes, expected) => {
    expect(formatMinutes(minutes)).toBe(expected)
  })
})
