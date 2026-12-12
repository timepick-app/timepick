import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { HourType, HoursImpact } from '@timepick/shared'
import { HoursImpactWarning } from '../HoursImpactWarning'

const HEURES: HourType = { id: 'ht-1', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }
const FORMATION: HourType = { id: 'ht-2', name: 'Formation', code: 'F', color: 'amber' as const, isDefault: false }

function impactOf(hourTypes: HourType[], minutes: number[], bookings: number, entries = 0): HoursImpact {
  return {
    hourTypes,
    realized: hourTypes.map((type, i) => ({
      hourTypeId: type.id,
      total: { minutes: minutes[i], hours: Math.round((minutes[i] / 60) * 100) / 100 },
    })),
    bookings,
    entries,
  }
}

const show = (impact: HoursImpact) => render(<HoursImpactWarning impact={impact} isChecking={false} isError={false} />)

describe('HoursImpactWarning', () => {
  it('un type : titre, chiffre seul et participations', () => {
    show(impactOf([HEURES], [750], 5))

    const banner = screen.getByRole('status')
    expect(banner).toHaveTextContent('Heures qui disparaîtront des exercices concernés')
    expect(screen.getByText('12h30')).toBeInTheDocument()
    expect(
      screen.getByText('5 participations passées ne compteront plus dans le tableau des heures, les exports et Mon agenda.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('term')).not.toBeInTheDocument()
  })

  it('deux types : une ligne par type, zéro compris, aucune somme', () => {
    show(impactOf([HEURES, FORMATION], [600, 0], 3))

    expect(screen.getAllByRole('term').map((node) => node.textContent)).toEqual(['Heures', 'Formation'])
    expect(screen.getAllByRole('definition').map((node) => node.textContent)).toEqual(['10h', '0h'])
  })

  it('membre avec heures déclarées : les annonce, au singulier comme au pluriel', () => {
    const { rerender } = show(impactOf([HEURES, FORMATION], [60, 120], 1, 1))

    expect(screen.getByText('1 participation passée ne comptera plus dans le tableau des heures, les exports et Mon agenda.')).toBeInTheDocument()
    expect(screen.getByText("1 déclaration d'heures sera supprimée avec le compte.")).toBeInTheDocument()

    rerender(<HoursImpactWarning impact={impactOf([HEURES], [300], 0, 4)} isChecking={false} isError={false} />)
    expect(screen.getByText("4 déclarations d'heures seront supprimées avec le compte.")).toBeInTheDocument()
    expect(screen.queryByText(/participation/)).not.toBeInTheDocument()
  })

  it('aucune heure, quel que soit le nombre de types : rien', () => {
    const { container } = show(impactOf([HEURES, FORMATION], [0, 0], 0))

    expect(container).toBeEmptyDOMElement()
  })

  it('lecture en cours, puis échec : texte de vérification, puis avertissement sans chiffre', () => {
    const { rerender } = render(<HoursImpactWarning impact={undefined} isChecking isError={false} />)
    expect(screen.getByRole('status')).toHaveTextContent('Vérification des heures concernées…')

    rerender(<HoursImpactWarning impact={undefined} isChecking={false} isError />)
    expect(screen.getByRole('alert')).toHaveTextContent(/n'ont pas pu être vérifiées/)
  })
})
