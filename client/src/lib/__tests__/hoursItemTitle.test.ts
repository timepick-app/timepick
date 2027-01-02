import { describe, expect, it } from 'vitest'
import type { MyHoursItem } from '@timepick/shared'
import { hoursItemTitle } from '../hourTypes'

const entry = (eventName: string | null, comment: string | null) =>
  ({ source: 'entry', eventName, comment }) as MyHoursItem

describe('hoursItemTitle', () => {
  it('événement, sinon commentaire, sinon aucun', () => {
    expect(hoursItemTitle(entry('Kermesse', 'Montage'))).toBe('Kermesse')
    expect(hoursItemTitle(entry(null, 'Rangement du local'))).toBe('Rangement du local')
    expect(hoursItemTitle(entry(null, null))).toBeNull()
  })
})
