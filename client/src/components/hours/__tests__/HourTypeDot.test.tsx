import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { HourType } from '@timepick/shared'
import { HourTypeDot } from '../HourTypeDot'

const LUCRATIVES: HourType = { id: 'l', name: 'Lucratives', code: 'L', color: 'blue', isDefault: true }
const ASSO: HourType = { id: 'a', name: 'Associatives', code: 'A', color: '#a1b2c3', isDefault: false }

describe('HourTypeDot', () => {
  it('un seul type : aucune pastille (P2)', () => {
    const { container } = render(<HourTypeDot type={LUCRATIVES} types={[LUCRATIVES]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('deux types : code, couleur du type, nom en étiquette accessible', () => {
    render(<HourTypeDot type={ASSO} types={[LUCRATIVES, ASSO]} />)
    const dot = screen.getByRole('img', { name: 'Associatives' })
    expect(dot).toHaveTextContent('A')
    expect(dot.getAttribute('style')).toContain('--category: #a1b2c3')
  })
})
