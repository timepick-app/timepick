import { useState } from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DatePicker } from '../date-picker'
import { DateTimePicker } from '../date-time-picker'
import { TimePicker } from '../time-picker'
import { setOrgTimezone, type OrgDay } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts). Les fuseaux d'organisation
// des tests « grille » sont choisis pour que la grille du navigateur et celle
// de l'organisation désignent des jours différents.
const day = (value: string) => value as OrgDay

beforeEach(() => {
  setOrgTimezone('Europe/Paris')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-02-10T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('TimePicker, champ vide', () => {
  it('rien de surligné, minutes désactivées ; choisir l’heure inscrit 14:00 et libère les minutes', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const onChange = vi.fn()
    function Host() {
      const [time, setTime] = useState('')
      return <TimePicker value={time} onChange={(next) => { onChange(next); setTime(next) }} aria-label="Début" />
    }
    render(<Host />)
    await user.click(screen.getByRole('button', { name: 'Début' }))
    const hours = within(screen.getByRole('listbox', { name: 'Heures' }))
    const minutes = within(screen.getByRole('listbox', { name: 'Minutes' }))
    expect(screen.queryByRole('option', { selected: true })).toBeNull()
    expect(minutes.getByRole('option', { name: '30' })).toBeDisabled()

    await user.click(hours.getByRole('option', { name: '14' }))
    expect(onChange).toHaveBeenLastCalledWith('14:00')
    expect(minutes.getByRole('option', { name: '00' })).toHaveAttribute('aria-selected', 'true')
    await user.click(minutes.getByRole('option', { name: '30' }))
    expect(onChange).toHaveBeenLastCalledWith('14:30')
  })
})

describe('DatePicker', () => {
  it('affiche le placeholder quand aucune date', () => {
    render(<DatePicker value={null} onChange={vi.fn()} placeholder="Choisir une date" />)
    expect(screen.getByRole('button', { name: /Choisir une date/ })).toBeInTheDocument()
  })

  it('affiche le jour formaté en français', () => {
    render(<DatePicker value={day('2026-02-15')} onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: /15 février 2026/ })).toBeInTheDocument()
  })

  it('émet le jour de l’organisation cliqué, pas le minuit du navigateur', async () => {
    // Minuit à New York le 15 = 18h le 14 à Pago Pago (UTC−11) : une grille
    // dans le fuseau du navigateur émettrait le 14.
    setOrgTimezone('Pacific/Pago_Pago')
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const onChange = vi.fn()
    render(<DatePicker value={null} onChange={onChange} />)

    await user.click(screen.getByRole('button', { name: /Choisir une date/ }))
    await user.click(within(screen.getByRole('grid')).getByText('15'))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('2026-02-15')
  })

  it('sélectionne dans la grille le jour de l’organisation reçu', async () => {
    // Midi du 15 à Kiritimati (UTC+14) = 17h le 14 à New York.
    setOrgTimezone('Pacific/Kiritimati')
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<DatePicker value={day('2026-02-15')} onChange={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: /15 février 2026/ }))
    const selected = within(screen.getByRole('grid')).getByRole('gridcell', { selected: true })
    expect(selected).toHaveTextContent('15')
  })

  it('désactive les jours antérieurs à minDate, minDate lui-même restant sélectionnable', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<DatePicker value={day('2026-02-15')} onChange={vi.fn()} minDate={day('2026-02-12')} />)

    await user.click(screen.getByRole('button', { name: /15 février 2026/ }))
    const grid = screen.getByRole('grid')
    expect(within(grid).getByRole('button', { name: /11 février/ })).toBeDisabled()
    expect(within(grid).getByRole('button', { name: /12 février/ })).toBeEnabled()
  })
})

describe('DateTimePicker', () => {
  it('affiche date + heure formatées', () => {
    render(<DateTimePicker value={{ day: day('2026-02-15'), time: '09:30' }} onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: /15 février 2026 à 09:30/ })).toBeInTheDocument()
  })

  it('abrège le mois en mode compact', () => {
    render(<DateTimePicker value={{ day: day('2026-02-15'), time: '09:30' }} onChange={vi.fn()} compact />)
    expect(
      screen.getByRole('button', { name: /15 fév.* 2026 à 09:30/ })
    ).toBeInTheDocument()
    // Le mois est abrégé : pas le libellé long « février ».
    expect(screen.queryByRole('button', { name: /février/ })).not.toBeInTheDocument()
  })

  it('préserve l\'heure quand on change la date', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const onChange = vi.fn()
    render(<DateTimePicker value={{ day: day('2026-02-10'), time: '09:30' }} onChange={onChange} />)

    await user.click(screen.getByRole('button', { name: /10 février 2026 à 09:30/ }))
    await user.click(within(screen.getByRole('grid')).getByText('20'))

    expect(onChange).toHaveBeenLastCalledWith({ day: '2026-02-20', time: '09:30' })
  })

  it('préserve la date quand on change l\'heure', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const onChange = vi.fn()
    render(<DateTimePicker value={{ day: day('2026-02-10'), time: '09:30' }} onChange={onChange} />)

    // Les colonnes d'heure vivent dans le popover : on l'ouvre, puis on choisit 10h.
    await user.click(screen.getByRole('button', { name: /10 février 2026 à 09:30/ }))
    await user.click(
      within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '10' })
    )

    expect(onChange).toHaveBeenLastCalledWith({ day: '2026-02-10', time: '10:30' })
  })

  it('sans valeur, une heure choisie en premier s’applique au jour de l’organisation', async () => {
    // 12h00Z le 10 février = 01h00 le 11 à Kiritimati (UTC+14), 07h00 le 10 à New York.
    setOrgTimezone('Pacific/Kiritimati')
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const onChange = vi.fn()
    render(<DateTimePicker value={null} onChange={onChange} />)

    await user.click(screen.getByRole('button', { name: /Choisir date et heure/ }))
    await user.click(
      within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '14' })
    )

    expect(onChange).toHaveBeenLastCalledWith({ day: '2026-02-11', time: '14:00' })
  })
})

describe('TimePicker', () => {
  function Harness({ onChange }: { onChange?: (v: string) => void }) {
    const [v, setV] = useState('09:00')
    return (
      <TimePicker value={v} onChange={(nv) => { setV(nv); onChange?.(nv) }} aria-label="Heure de début" />
    )
  }

  beforeEach(() => {
    vi.useRealTimers()
  })

  it('affiche la valeur sur le déclencheur', () => {
    render(<TimePicker value="09:30" onChange={vi.fn()} aria-label="Heure de début" />)
    expect(screen.getByRole('button', { name: /Heure de début/ })).toHaveTextContent('09:30')
  })

  it('émet la valeur choisie via les colonnes du popover', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    await user.click(screen.getByRole('button', { name: /Heure de début/ }))
    await user.click(
      within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '14' })
    )
    expect(onChange).toHaveBeenLastCalledWith('14:00')

    await user.click(
      within(screen.getByRole('listbox', { name: 'Minutes' })).getByRole('option', { name: '30' })
    )
    expect(onChange).toHaveBeenLastCalledWith('14:30')
    expect(screen.getByRole('button', { name: /Heure de début/ })).toHaveTextContent('14:30')
    // Les minutes terminent la saisie : la liste se ferme, le focus revient au champ
    // (au clavier, Tab mène ensuite au champ suivant au lieu de boucler dans les colonnes).
    expect(screen.queryByRole('listbox', { name: 'Minutes' })).toBeNull()
    expect(screen.getByRole('button', { name: /Heure de début/ })).toHaveFocus()
  })
})
