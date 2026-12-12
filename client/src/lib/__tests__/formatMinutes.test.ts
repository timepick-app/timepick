import { describe, expect, it } from 'vitest'
import { formatMinutes } from '../formatMinutes'

describe('formatMinutes', () => {
  it.each([
    [0, '0h'],
    [45, '0h45'],
    [60, '1h'],
    [65, '1h05'],
    [750, '12h30'],
    // 38,1666… h : jamais « 38,17h » ni « 38h10 » arrondi depuis les heures décimales.
    [2290, '38h10'],
    [6000, '100h'],
  ])('%i min → « %s »', (minutes, expected) => {
    expect(formatMinutes(minutes)).toBe(expected)
  })
})
