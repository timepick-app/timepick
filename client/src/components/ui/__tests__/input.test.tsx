import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Input } from '../input'
import { Textarea } from '../textarea'
import { Button } from '../button'

describe('états d’erreur des champs', () => {
  it.each([
    ['Input', <Input key="i" aria-label="Champ" aria-invalid="true" />],
    ['Textarea', <Textarea key="t" aria-label="Champ" aria-invalid="true" />],
  ])('%s porte la bordure et l’anneau destructifs quand aria-invalid', (_n, el) => {
    render(el)
    const cls = screen.getByLabelText('Champ').className
    expect(cls).toContain('aria-[invalid=true]:border-destructive')
    expect(cls).toContain('aria-[invalid=true]:focus-visible:ring-destructive')
    expect(cls).not.toContain('ring-destructive/30')
  })
})

describe('Button link', () => {
  it('est souligné au repos', () => {
    render(<Button variant="link">Lien</Button>)
    const cls = screen.getByRole('button', { name: 'Lien' }).className
    expect(cls).toMatch(/(^|\s)underline(\s|$)/)
  })
})
