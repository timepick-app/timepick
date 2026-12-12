import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CategoryDot, customCodeInk } from '../category-dot'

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

  it('clé de la série : jetons de la série, aucun style en ligne, aucun contour', () => {
    render(<CategoryDot color="teal" code="F" label="Formation" />)
    const dot = screen.getByRole('img', { name: 'Formation' })
    expect(dot).toHaveClass('bg-category-teal', 'text-category-foreground')
    expect(dot.className).not.toMatch(/\bring-/)
    expect(dot).not.toHaveAttribute('style')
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

  it('couleur personnalisée : fond tel quel, encre du code calculée (blanc sur foncé, encre sur clair)', () => {
    render(
      <>
        <CategoryDot color="#1a237e" code="N" label="Nuit" />
        <CategoryDot color="#FFEB3B" code="S" label="Soleil" />
      </>,
    )
    expect(screen.getByRole('img', { name: 'Nuit' })).toHaveStyle({ backgroundColor: '#1a237e', color: '#ffffff' })
    expect(screen.getByRole('img', { name: 'Soleil' })).toHaveStyle({ backgroundColor: '#FFEB3B', color: '#09090b' })
  })

  it.each(['red; background-image: url(x)', '#12345', 'rgb(0,0,0)', 'BLUE', ''])(
    'valeur brute refusée (%s) : pastille neutre, aucun style en ligne',
    (color) => {
      render(<CategoryDot color={color} code="X" label="Inconnu" />)
      const dot = screen.getByRole('img', { name: 'Inconnu' })
      expect(dot).not.toHaveAttribute('style')
      expect(dot).toHaveClass('bg-muted')
    },
  )

  it('customCodeInk : meilleur contraste des deux encres, sous 4,5:1 dans la bande médiane', () => {
    expect(customCodeInk('#777777').contrast).toBeCloseTo(4.48, 2)
    expect(customCodeInk('#777777').contrast).toBeLessThan(4.5)
    expect(customCodeInk('#a1b2c3')).toEqual({ color: '#09090b', contrast: expect.any(Number) })
    expect(customCodeInk('#a1b2c3').contrast).toBeGreaterThan(4.5)
  })
})
