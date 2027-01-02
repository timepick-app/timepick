import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CategoryDot, categoryTintClasses, customFillContrast } from '../category-dot'

describe('CategoryDot', () => {
  it('étiquette accessible et infobulle = nom', async () => {
    render(<CategoryDot color="blue" code="L" label="Lucratives" />)
    const dot = screen.getByRole('img', { name: 'Lucratives' })
    expect(dot).toHaveTextContent('L')
    await userEvent.setup().hover(dot)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Lucratives')
  })

  it('décorative : masquée aux technologies d’assistance, sans infobulle', async () => {
    render(<CategoryDot color="blue" code="L" label="Lucratives" decorative />)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    const dot = screen.getByText('L')
    expect(dot).toHaveAttribute('aria-hidden', 'true')
    await userEvent.setup().hover(dot)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('pastille et badge : même teinte, même bordure, même encre', () => {
    render(
      <>
        <CategoryDot color="teal" code="F" label="Formation" />
        <CategoryDot shape="badge" color="teal" code="F" label="Formation complète" />
      </>,
    )
    const dot = screen.getByRole('img', { name: 'Formation' })
    const badge = screen.getByText('Formation complète').parentElement as HTMLElement
    for (const mark of [dot, badge]) {
      expect(mark.getAttribute('style')).toContain('--category: hsl(var(--category-teal))')
      expect(mark).toHaveClass(categoryTintClasses, 'border-[color:var(--category)]', 'text-foreground')
    }
  })

  it('badge : nom complet écrit, fond teinté et bordure de la couleur, aucun code ; valeur brute refusée', () => {
    render(
      <>
        <CategoryDot shape="badge" color="amber" code="A" label="Associatives" />
        <CategoryDot shape="badge" color="#1a237e" code="N" label="Nuit" />
        <CategoryDot shape="badge" color="red; background: url(x)" code="X" label="Inconnu" />
      </>,
    )
    const badge = screen.getByText('Associatives').parentElement as HTMLElement
    expect(badge.getAttribute('style')).toContain('--category: hsl(var(--category-amber))')
    expect(badge).toHaveClass('text-foreground')
    expect(screen.queryByText('A')).not.toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect((screen.getByText('Nuit').parentElement as HTMLElement).getAttribute('style')).toContain('--category: #1a237e')
    expect((screen.getByText('Inconnu').parentElement as HTMLElement).getAttribute('style')).toContain('--category: hsl(var(--muted-foreground))')
  })

  it('couleur personnalisée : reprise telle quelle', () => {
    render(<CategoryDot color="#1a237e" code="N" label="Nuit" />)
    expect(screen.getByRole('img', { name: 'Nuit' }).getAttribute('style')).toContain('--category: #1a237e')
  })

  it.each(['red; background-image: url(x)', '#12345', 'rgb(0,0,0)', 'BLUE', ''])(
    'valeur brute refusée (%s) : pastille neutre',
    (color) => {
      render(<CategoryDot color={color} code="X" label="Inconnu" />)
      expect(screen.getByRole('img', { name: 'Inconnu' }).getAttribute('style')).toBe('--category: hsl(var(--muted-foreground));')
    },
  )

  it('customFillContrast : contraste sur la carte blanche, sous 3:1 pour une teinte claire', () => {
    expect(customFillContrast('#777777')).toBeCloseTo(4.48, 2)
    expect(customFillContrast('#a1b2c3')).toBeLessThan(3)
  })
})
