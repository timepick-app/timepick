import { useState, type ComponentProps } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { Combobox, type ComboboxOption } from '../combobox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../dialog'
import { Label } from '../label'

const EVENTS: ComboboxOption[] = [
  { value: 'kermesse', label: 'Kermesse de printemps', group: 'En cours et à venir' },
  { value: 'fete', label: "Fête de l'école", group: 'En cours et à venir' },
  { value: 'reunion', label: 'Réunion des bénévoles', group: 'Passés' },
  { value: 'spectacle', label: 'Spectacle de fin d’année', group: 'Passés' },
]

function Harness({
  initial = '',
  onChange = () => {},
  ...props
}: { initial?: string; onChange?: (v: string) => void } & Partial<ComponentProps<typeof Combobox>>) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <Label htmlFor="event">Événement</Label>
      <Combobox
        id="event"
        options={EVENTS}
        value={value}
        onChange={(next) => {
          setValue(next)
          onChange(next)
        }}
        placeholder="Choisir un événement"
        searchLabel="Rechercher un événement"
        {...props}
      />
    </>
  )
}

const optionNames = () => screen.queryAllByRole('option').map((o) => o.textContent)

async function openWith(user: UserEvent) {
  await user.click(screen.getByRole('combobox', { name: 'Événement' }))
  return screen.findByRole('combobox', { name: 'Rechercher un événement' })
}

describe('Combobox', () => {
  it('valeur choisie dans la couleur normale du texte, texte d’invite en gris', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const trigger = screen.getByRole('combobox', { name: 'Événement' })
    expect(within(trigger).getByText('Choisir un événement')).toHaveClass('text-muted-foreground')

    await openWith(user)
    await user.click(screen.getByRole('option', { name: 'Kermesse de printemps' }))
    const value = within(trigger).getByText('Kermesse de printemps')
    expect(value).not.toHaveClass('text-muted-foreground')
    expect(trigger).toHaveClass('text-foreground')
  })

  it('champ de recherche nommé « search » : Bitwarden ne le prend pas pour un champ de connexion', async () => {
    render(<Harness />)
    expect(await openWith(userEvent.setup())).toHaveAttribute('name', 'search')
  })

  it('filtre sans tenir compte de la casse ni des accents', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const search = await openWith(user)

    await user.type(search, 'FETE')
    await waitFor(() => expect(optionNames()).toEqual(["Fête de l'école"]))

    await user.clear(search)
    await user.type(search, 'reunion des benevoles')
    await waitFor(() => expect(optionNames()).toEqual(['Réunion des bénévoles']))

    // Apostrophe droite tapée au clavier contre apostrophe courbe du libellé.
    await user.clear(search)
    await user.type(search, "fin d'annee")
    await waitFor(() => expect(optionNames()).toEqual(['Spectacle de fin d’année']))
  })

  it('chaque frappe ramène la liste en haut', async () => {
    const user = userEvent.setup()
    render(<Harness initial="spectacle" />)
    const search = await openWith(user)
    const list = screen.getByRole('listbox')
    list.scrollTop = 80

    await user.type(search, 'e')
    expect(list.scrollTop).toBe(0)
  })

  it('classe les résultats : début du libellé, début d’un mot, sous-chaîne', async () => {
    const user = userEvent.setup()
    const zones: ComboboxOption[] = [
      { value: 'vostok', label: 'Antarctica/Vostok — UTC+5' },
      { value: 'tokyo', label: 'Asia/Tokyo — UTC+9' },
      { value: 'vladivostok', label: 'Asia/Vladivostok — UTC+10' },
      { value: 'tokelau', label: 'Tokelau — UTC+13' },
    ]
    render(<Harness options={zones} />)
    const search = await openWith(user)

    // Le libellé qui commence par « tok » passe en tête.
    await user.type(search, 'tok')
    await waitFor(() =>
      expect(optionNames()).toEqual([
        'Tokelau — UTC+13',
        'Asia/Tokyo — UTC+9',
        'Antarctica/Vostok — UTC+5',
        'Asia/Vladivostok — UTC+10',
      ]),
    )
    // Entrée choisit l'option en tête.
    await user.keyboard('{Enter}')
    expect(screen.getByRole('combobox', { name: 'Événement' })).toHaveTextContent('Tokelau — UTC+13')
  })

  it('n’affiche que les options contenant chaque mot tapé, dans n’importe quel ordre', async () => {
    const user = userEvent.setup()
    // Les lettres de « alice » se suivent, dispersées, dans les deux autres entrées.
    const members: ComboboxOption[] = [
      { value: 'david', label: 'David Lefèvre', description: 'david@recette.test', group: 'Invités' },
      { value: 'alice', label: 'Alice Martin', description: 'alice@recette.test', group: 'Invités' },
      { value: 'marie', label: 'Marie-Christine Dupont-Lagarrigue', description: 'marie@recette.test', group: 'Autres' },
    ]
    render(<Harness options={members} />)
    const search = await openWith(user)
    for (const query of ['alice', 'alice@recette', 'martin alice', 'ALICE  mar']) {
      await user.clear(search)
      await user.type(search, query)
      await waitFor(() => expect(optionNames()).toEqual(['Alice Martin, alice@recette.test']))
    }
    await user.clear(search)
    await user.type(search, 'alice lefevre')
    await waitFor(() => expect(optionNames()).toEqual([]))
  })

  it('range les options sous leur groupe et masque un groupe sans résultat', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const search = await openWith(user)

    const upcoming = screen.getByRole('group', { name: 'En cours et à venir' })
    const past = screen.getByRole('group', { name: 'Passés' })
    expect(within(upcoming).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Kermesse de printemps',
      "Fête de l'école",
    ])
    expect(within(past).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Réunion des bénévoles',
      'Spectacle de fin d’année',
    ])

    await user.type(search, 'spectacle')
    await waitFor(() => expect(screen.queryByRole('group', { name: 'En cours et à venir' })).not.toBeInTheDocument())
    expect(screen.getByRole('group', { name: 'Passés' })).toBeInTheDocument()
  })

  it('garde l’ordre d’origine des groupes pendant la recherche, même si le meilleur résultat est dans le dernier', async () => {
    const user = userEvent.setup()
    render(
      <Harness
        options={[
          { value: 'a', label: 'Ancien gala', group: 'En cours et à venir' },
          { value: 'c', label: 'Gala de l’an dernier', group: 'Passés' },
        ]}
      />
    )
    // « ga » : le meilleur rang (préfixe) est dans « Passés », le dernier groupe.
    await user.type(await openWith(user), 'ga')
    await waitFor(() => expect(optionNames()).toEqual(['Ancien gala', 'Gala de l’an dernier']))
    const upcoming = screen.getByRole('group', { name: 'En cours et à venir' })
    const past = screen.getByRole('group', { name: 'Passés' })
    expect(upcoming.compareDocumentPosition(past) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('annonce « Aucun résultat. » quand rien ne correspond, ou le texte fourni', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<Harness />)
    await user.type(await openWith(user), 'atlantide')
    expect(await screen.findByText('Aucun résultat.')).toBeInTheDocument()
    expect(optionNames()).toEqual([])
    unmount()

    render(<Harness emptyText="Aucun événement ne correspond." />)
    await user.type(await openWith(user), 'atlantide')
    expect(await screen.findByText('Aucun événement ne correspond.')).toBeInTheDocument()
  })

  it('au clavier : flèches puis Entrée choisissent, le focus revient sur le déclencheur', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial="kermesse" onChange={onChange} />)
    const trigger = screen.getByRole('combobox', { name: 'Événement' })
    trigger.focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('combobox', { name: 'Rechercher un événement' })

    // L'entrée courante est surlignée à l'ouverture.
    expect(screen.getByRole('option', { name: 'Kermesse de printemps' })).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(screen.getByRole('option', { name: 'Réunion des bénévoles' })).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{Enter}')

    expect(onChange).toHaveBeenCalledWith('reunion')
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    expect(trigger).toHaveTextContent('Réunion des bénévoles')
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('Échap ferme sans rien choisir, vide la recherche et rend le focus au déclencheur', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial="fete" onChange={onChange} />)
    const trigger = screen.getByRole('combobox', { name: 'Événement' })
    await user.type(await openWith(user), 'spec')
    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    expect(onChange).not.toHaveBeenCalled()
    expect(trigger).toHaveTextContent("Fête de l'école")
    await waitFor(() => expect(trigger).toHaveFocus())

    await user.click(trigger)
    expect(await screen.findByRole('combobox', { name: 'Rechercher un événement' })).toHaveValue('')
    expect(optionNames()).toHaveLength(4)
  })

  it('valeur contrôlée : le déclencheur suit `value`, la coche marque l’option choisie, sinon le texte d’invite', async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <Combobox id="c" options={EVENTS} value="" onChange={() => {}} placeholder="Choisir un événement" searchLabel="Rechercher" />,
    )
    const trigger = screen.getByRole('combobox')
    expect(trigger).toHaveTextContent('Choisir un événement')

    rerender(
      <Combobox id="c" options={EVENTS} value="spectacle" onChange={() => {}} placeholder="Choisir un événement" searchLabel="Rechercher" />,
    )
    expect(trigger).toHaveTextContent('Spectacle de fin d’année')

    await user.click(trigger)
    const checked = screen.getAllByRole('option').filter((o) => o.querySelector('svg')?.classList.contains('opacity-100'))
    expect(checked.map((o) => o.textContent)).toEqual(['Spectacle de fin d’année'])
  })

  it('transmet id, aria-describedby et aria-invalid au déclencheur ; `sm` le passe en h-8', () => {
    render(
      <>
        <Harness aria-describedby="event-error" aria-invalid size="sm" />
        <p id="event-error">Choisissez un événement.</p>
      </>,
    )
    const trigger = screen.getByRole('combobox', { name: 'Événement' })
    expect(trigger).toHaveAttribute('id', 'event')
    expect(trigger).toHaveAttribute('aria-invalid', 'true')
    expect(trigger).toHaveAccessibleDescription('Choisissez un événement.')
    expect(trigger).toHaveClass('h-8')
    expect(trigger).not.toHaveClass('h-9')
  })

  it('ouverte dans un Dialog, la liste est portée dans la modale (sinon son verrou bloque la molette)', async () => {
    const user = userEvent.setup()
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Déclarer</DialogTitle>
          <DialogDescription>Formulaire</DialogDescription>
          <Harness />
        </DialogContent>
      </Dialog>,
    )
    await openWith(user)
    expect(screen.getByRole('dialog', { name: 'Déclarer' })).toContainElement(screen.getByRole('listbox'))
  })
})
