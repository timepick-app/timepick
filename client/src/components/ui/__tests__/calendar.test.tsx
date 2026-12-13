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
})
