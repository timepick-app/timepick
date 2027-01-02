import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { HourType, HoursTypeTotal } from '@timepick/shared'
import { HoursTotals } from '../HoursTotals'

const HEURES: HourType = { id: 'ht-1', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }
const FORMATION: HourType = { id: 'ht-2', name: 'Formation', code: 'F', color: 'amber' as const, isDefault: false }

const total = (hourTypeId: string, minutes: number): HoursTypeTotal => ({
  hourTypeId,
  total: { minutes, hours: Math.round((minutes / 60) * 100) / 100 },
})

describe('HoursTotals (compact)', () => {
  it('un seul type : le chiffre seul, sans nom ni liste', () => {
    const { container } = render(<HoursTotals hourTypes={[HEURES]} totals={[total('ht-1', 750)]} />)

    expect(container).toHaveTextContent(/^12h30$/)
    expect(screen.queryByText('Heures')).not.toBeInTheDocument()
    expect(container.querySelector('dl')).toBeNull()
  })

  it('deux types : une ligne par type dans l’ordre reçu, sans total tous types confondus', () => {
    render(<HoursTotals hourTypes={[HEURES, FORMATION]} totals={[total('ht-2', 90), total('ht-1', 600)]} />)

    const terms = screen.getAllByRole('term').map((node) => node.textContent)
    const values = screen.getAllByRole('definition').map((node) => node.textContent)
    expect(terms).toEqual(['Heures', 'Formation'])
    expect(values).toEqual(['10h', '1h30'])
    // 690 min = 11h30 : aucune somme affichée.
    expect(screen.queryByText('11h30')).not.toBeInTheDocument()
  })

  it('deux types : un type à zéro (ou sans total reçu) garde sa ligne, à « 0h »', () => {
    render(<HoursTotals hourTypes={[HEURES, FORMATION]} totals={[total('ht-1', 45)]} />)

    expect(screen.getAllByRole('definition').map((node) => node.textContent)).toEqual(['0h45', '0h'])
  })

  it('heures en attente : à part du total de leur type, rien à zéro', () => {
    render(<HoursTotals hourTypes={[HEURES, FORMATION]} totals={[total('ht-1', 720)]} pending={[total('ht-1', 180), total('ht-2', 0)]} />)

    expect(screen.getAllByRole('definition').map((node) => node.textContent?.trim())).toEqual(['12h 3h en attente', '0h'])
  })
})
