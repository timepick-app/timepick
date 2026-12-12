import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HourType } from '@timepick/shared'
import { HourTypeField } from '../HourTypeField'

const types = (count: number): HourType[] =>
  Array.from({ length: count }, (_, index) => ({ id: `ht-${index}`, name: `Type ${index}`, code: `T${index}`, color: 'blue' as const, isDefault: index === 0 }))

describe('HourTypeField', () => {
  it('un seul type : rien n’est rendu (AD-5)', () => {
    const { container } = render(<HourTypeField idPrefix="t" types={types(1)} value="ht-0" onChange={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('deux types : boutons radio, valeur cochée, choix remonté', async () => {
    const onChange = vi.fn()
    render(<HourTypeField idPrefix="t" types={types(2)} value="ht-0" onChange={onChange} />)

    const group = screen.getByRole('radiogroup', { name: "Type d'heures" })
    expect(group).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Type 0' })).toBeChecked()
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Type 1' }))
    expect(onChange).toHaveBeenCalledWith('ht-1')
  })

  it('deux types : chaque type en badge à sa couleur, jamais pastille + nom ; « Comme l’événement » en texte', () => {
    const [first, second] = types(2)
    render(<HourTypeField idPrefix="t" types={[first, second]} value={null} onChange={vi.fn()} inheritFrom={first} />)

    for (const type of [first, second]) {
      const label = screen.getByRole('radio', { name: type.name }).closest('label')!
      expect(within(label).queryByText(type.code)).toBeNull()
      expect(within(label).getByText(type.name).closest('[style*="--category"]')).not.toBeNull()
    }
    const inherit = screen.getByRole('radio', { name: "Comme l'événement (Type 0)" }).closest('label')!
    expect(inherit.querySelector('[style*="--category"]')).toBeNull()
  })

  it('cinq types : encore des boutons radio', () => {
    render(<HourTypeField idPrefix="t" types={types(5)} value="ht-0" onChange={vi.fn()} />)
    expect(screen.getAllByRole('radio')).toHaveLength(5)
  })

  it('plus de 5 types : un Select, valeur en couleur normale du texte', () => {
    render(<HourTypeField idPrefix="t" types={types(6)} value="ht-3" onChange={vi.fn()} />)

    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    const trigger = screen.getByRole('combobox', { name: "Type d'heures" })
    expect(trigger).toHaveTextContent('Type 3')
    expect(trigger).toHaveClass('text-foreground')
    // Type choisi en badge à sa couleur, sans pastille à code (D2).
    expect(within(trigger).getByText('Type 3').closest('[style*="--category"]')).not.toBeNull()
    expect(within(trigger).queryByText('T3')).toBeNull()
  })

  it('« Comme l’événement » en premier (radios), coché pour null, et remonte null', async () => {
    const onChange = vi.fn()
    render(
      <HourTypeField idPrefix="t" types={types(2)} value={null} onChange={onChange} inheritFrom={types(2)[1]} />,
    )

    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(3)
    expect(radios[0]).toHaveAccessibleName("Comme l'événement (Type 1)")
    expect(radios[0]).toBeChecked()

    await userEvent.setup().click(screen.getByRole('radio', { name: 'Type 0' }))
    expect(onChange).toHaveBeenLastCalledWith('ht-0')
  })

  it('« Comme l’événement » aussi dans le Select, affiché pour null', () => {
    render(<HourTypeField idPrefix="t" types={types(6)} value={null} onChange={vi.fn()} inheritFrom={types(6)[2]} />)
    const trigger = screen.getByRole('combobox', { name: "Type d'heures" })
    expect(trigger).toHaveTextContent("Comme l'événement (Type 2)")
    expect(trigger.querySelector('.rounded-full[aria-hidden="true"]')).toBeNull()
  })

  it('choisir « Comme l’événement » remonte null', async () => {
    const onChange = vi.fn()
    render(<HourTypeField idPrefix="t" types={types(2)} value="ht-1" onChange={onChange} inheritFrom={types(2)[0]} />)
    await userEvent.setup().click(screen.getByRole('radio', { name: "Comme l'événement (Type 0)" }))
    expect(onChange).toHaveBeenCalledWith(null)
  })

  it('Select : choisir un type remonte son id, « Comme l’événement » remonte null', async () => {
    // Radix Select sous jsdom : capture de pointeur et défilement absents.
    for (const name of ['hasPointerCapture', 'releasePointerCapture', 'scrollIntoView']) {
      Object.defineProperty(HTMLElement.prototype, name, { value: () => false, configurable: true })
    }
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(<HourTypeField idPrefix="t" types={types(6)} value="ht-1" onChange={onChange} inheritFrom={types(6)[0]} />)

    await user.click(screen.getByRole('combobox', { name: "Type d'heures" }))
    await user.click(screen.getByRole('option', { name: 'Type 4' }))
    expect(onChange).toHaveBeenLastCalledWith('ht-4')

    await user.click(screen.getByRole('combobox', { name: "Type d'heures" }))
    await user.click(screen.getByRole('option', { name: "Comme l'événement (Type 0)" }))
    expect(onChange).toHaveBeenLastCalledWith(null)
  })
})
