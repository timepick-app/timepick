import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Calendar } from '../calendar'
import { setOrgTimezone } from '@/lib/orgTime'

describe('Calendar', () => {
  it('libellés de navigation en français', () => {
    setOrgTimezone('Europe/Paris')
    render(<Calendar mode="single" />)
    expect(screen.getByRole('button', { name: 'Aller au mois précédent' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Aller au mois suivant' })).toBeInTheDocument()
  })

  it('jours lus « 1er juillet » puis « 2 juillet » par les lecteurs d’écran', () => {
    render(<Calendar mode="single" month={new Date(2027, 6, 15)} />)
    expect(screen.getByRole('button', { name: /^jeudi 1er juillet 2027/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^vendredi 2 juillet 2027/ })).toBeInTheDocument()
  })
})
