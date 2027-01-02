import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { HourType, HoursImpact } from '@timepick/shared'
import { HoursImpactWarning } from '../HoursImpactWarning'

const HEURES: HourType = { id: 'ht-1', name: 'Heures', code: 'H', color: 'blue' as const, isDefault: true }
const FORMATION: HourType = { id: 'ht-2', name: 'Formation', code: 'F', color: 'amber' as const, isDefault: false }

function impactOf(hourTypes: HourType[], minutes: number[], bookings: number, entries = 0, pending: number[] = [], pendingEntries = 0): HoursImpact {
  return {
    hourTypes,
    realized: hourTypes.map((type, i) => ({
      hourTypeId: type.id,
      total: { minutes: minutes[i], hours: Math.round((minutes[i] / 60) * 100) / 100 },
    })),
    bookings,
    entries,
    pending: pending.map((value, i) => ({ hourTypeId: hourTypes[i].id, total: { minutes: value, hours: value / 60 } })),
    pendingEntries,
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

  it('membre avec heures déclarées : suppression annoncée, avec ses participations s’il en a', () => {
    const { rerender } = show(impactOf([HEURES, FORMATION], [60, 120], 1, 1))

    expect(screen.getByText('1 participation passée ne comptera plus dans le tableau des heures, les exports et Mon agenda.')).toBeInTheDocument()
    expect(screen.getByText('Heures réalisées')).toBeInTheDocument()
    expect(screen.getByText('Ces heures seront supprimées avec le compte.')).toBeInTheDocument()

    rerender(<HoursImpactWarning impact={impactOf([HEURES], [300], 0, 4)} isChecking={false} isError={false} />)
    expect(screen.getByText('Ces heures seront supprimées avec le compte.')).toBeInTheDocument()
    expect(screen.queryByText('Heures en attente de validation')).not.toBeInTheDocument()
    expect(screen.queryByText(/participation/)).not.toBeInTheDocument()
  })

  it('déclarations en attente : annoncées à part, par type, jamais additionnées aux heures validées', () => {
    show(impactOf([HEURES, FORMATION], [60, 0], 0, 1, [120, 30], 3))

    expect(screen.getByRole('status')).toHaveTextContent(
      /^Heures réaliséesHeures1hFormation0hHeures en attente de validationHeures2hFormation0h30Ces heures seront supprimées avec le compte\.$/,
    )
  })

  it('seulement des heures en attente : avertit quand même, sans chiffre d’heures réalisées', () => {
    show(impactOf([HEURES], [0], 0, 0, [90], 1))

    expect(screen.getByRole('status')).toHaveTextContent(/^Heures en attente de validation1h30Ces heures seront supprimées avec le compte\.$/)
    expect(screen.queryByText('0h')).not.toBeInTheDocument()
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
