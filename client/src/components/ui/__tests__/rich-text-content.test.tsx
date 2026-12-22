import { render, screen } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import { RichTextContent } from '../rich-text-content'

describe('RichTextContent', () => {
  it('supprime <script> injecté dans le HTML', () => {
    const { container } = render(
      <RichTextContent html='<p>hi<script>alert(1)<\/script></p>' />,
    )
    expect(container.querySelector('script')).toBeNull()
    expect(container.innerHTML).not.toContain('alert')
    expect(screen.getByText('hi')).toBeInTheDocument()
  })

  it.each([
    ['chaîne vide', ''],
    ['null', null],
    ['undefined', undefined],
    ['HTML vide <p></p>', '<p></p>'],
  ])('retourne null pour un contenu vide (%s)', (_label, html) => {
    const { container } = render(<RichTextContent html={html} />)
    expect(container.firstChild).toBeNull()
  })

  it('applique la className transmise', () => {
    const { container } = render(
      <RichTextContent html="<p>texte</p>" className="ma-classe" />,
    )
    const wrapper = container.firstChild as HTMLElement
    expect(wrapper.className).toContain('ma-classe')
  })
})
