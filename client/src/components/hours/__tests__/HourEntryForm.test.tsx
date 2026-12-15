import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { HourType, LastHourEntry, MyHoursEntryItem, MyHoursItem } from '@timepick/shared'
import type { MemberEvent } from '@/types/member'
import { setOrgTimezone, type OrgDay } from '@/lib/orgTime'
import { HourEntryFormProvider, useHourEntryForm } from '../HourEntryFormProvider'
import type { HourEntryPrefill } from '../HourEntryForm'

const { toastSuccess, toastError } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: toastError } }))
const media = vi.hoisted(() => ({ mobile: false }))
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => media.mobile }))
vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

import api from '@/services/api'

const apiGet = vi.mocked(api.get)
const apiPost = vi.mocked(api.post)
const apiPut = vi.mocked(api.put)
const apiDelete = vi.mocked(api.delete)

const ASSOCIATIVES: HourType = { id: 't-a', name: 'Associatives', code: 'A', color: 'blue', isDefault: true }
const FORMATION: HourType = { id: 't-f', name: 'Formation', code: 'F', color: 'teal', isDefault: false }

const KERMESSE: MemberEvent = {
  uuid: 'e-kermesse',
  name: 'Kermesse',
  // 12 → 14 juin 2026, Paris.
  startDate: '2026-06-12T07:00:00Z',
  endDate: '2026-06-14T16:00:00Z',
  myBookingCount: 0,
  isUpcoming: false,
  hourTypeId: 't-f',
}
const FORUM: MemberEvent = { ...KERMESSE, uuid: 'e-forum', name: 'Forum', startDate: '2026-07-01T07:00:00Z', endDate: '2026-07-01T16:00:00Z', isUpcoming: true, hourTypeId: 't-a' }

let types: HourType[]
let last: LastHourEntry | null
let events: MemberEvent[]

function Opener({ prefill }: { prefill?: HourEntryPrefill }) {
  const { open } = useHourEntryForm()
  return <button onClick={() => open(prefill)}>Ouvrir</button>
}

async function openForm(prefill?: HourEntryPrefill) {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <HourEntryFormProvider>
        <Opener prefill={prefill} />
      </HourEntryFormProvider>
    </QueryClientProvider>,
  )
  // Types, dernière déclaration et événements chargés avant l'ouverture, comme dans l'app.
  await vi.waitFor(() => expect(apiGet).toHaveBeenCalledTimes(3))
  await user.click(screen.getByRole('button', { name: 'Ouvrir' }))
  const dialog = await screen.findByRole('dialog', { name: 'Déclarer des heures' })
  await within(dialog).findByRole('button', { name: /Enregistrer|Chargement/ })
  await vi.waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Chargement…' })).toBeNull())
  return { user, dialog, queryClient }
}

const save = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Enregistrer' })

/** Texte du motif rattaché au bouton « Enregistrer » (R11), `null` s'il est actif. */
function blockingReason(dialog: HTMLElement): string | null {
  const button = save(dialog)
  if (!(button as HTMLButtonElement).disabled) return null
  const id = button.getAttribute('aria-describedby')
  return id ? document.getElementById(id)?.textContent ?? '' : 'sans motif'
}

beforeEach(() => {
  setOrgTimezone('Europe/Paris')
  // 20 juin 2026, 12:00 à Paris ; le process est à New York (vitest.config.ts).
  vi.useFakeTimers({ shouldAdvanceTime: true }).setSystemTime(new Date('2026-06-20T10:00:00Z'))
  types = [ASSOCIATIVES, FORMATION]
  last = { hourTypeId: 't-f', durationMinutes: 150 }
  events = [KERMESSE, FORUM]
  apiGet.mockReset().mockImplementation(async (url: string) => {
    const data = url === '/me/hour-types' ? types : url === '/me/hour-entries/last' ? last : url === '/me/events' ? events : null
    return { data: { data } }
  })
  apiPost.mockReset()
  apiPut.mockReset()
  apiDelete.mockReset()
  toastSuccess.mockReset()
  toastError.mockReset()
  media.mobile = false
})

afterEach(() => {
  vi.useRealTimers()
})

describe('HourEntryForm — valeurs par défaut (P3)', () => {
  it('formulaire vierge : aujourd’hui, aucun événement, type de la dernière déclaration, horaires vides et motif affiché', async () => {
    const { dialog } = await openForm()

    expect(within(dialog).getByRole('button', { name: 'Date' })).toHaveTextContent('20 juin 2026')
    expect(within(dialog).getByRole('combobox', { name: 'Événement (facultatif)' })).toHaveTextContent('Aucun événement')
    expect(within(dialog).getByRole('radio', { name: 'Formation' })).toBeChecked()
    expect(within(dialog).getByRole('button', { name: 'Début' })).toHaveTextContent('Choisir une heure')
    expect(blockingReason(dialog)).toBe('Choisissez une heure de début et une heure de fin.')
  })

  it('début choisi : la fin vaut début + durée de la dernière déclaration', async () => {
    const { user, dialog } = await openForm()

    await user.click(within(dialog).getByRole('button', { name: 'Début' }))
    await user.click(within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '09' }))
    await user.click(within(screen.getByRole('listbox', { name: 'Minutes' })).getByRole('option', { name: '15' }))

    expect(within(dialog).getByRole('button', { name: 'Fin' })).toHaveTextContent('11:45')
    expect(within(dialog).getByText(/Durée : 2h30/)).toBeInTheDocument()
    expect(blockingReason(dialog)).toBeNull()
  })

  it('sans dernière déclaration : type par défaut, fin vide après le début', async () => {
    last = null
    const { dialog } = await openForm({ start: '09:00' })
    expect(within(dialog).getByRole('radio', { name: 'Associatives' })).toBeChecked()
    expect(within(dialog).getByRole('button', { name: 'Fin' })).toHaveTextContent('Choisir une heure')
  })

  it('depuis un événement : événement et son type préremplis, période en aide', async () => {
    const { dialog } = await openForm({ eventId: 'e-forum' })

    const field = within(dialog).getByRole('combobox', { name: 'Événement (facultatif)' })
    expect(field).toHaveTextContent('Forum')
    expect(within(dialog).getByRole('radio', { name: 'Associatives' })).toBeChecked()
    expect(document.getElementById(field.getAttribute('aria-describedby')!)).toHaveTextContent('Événement du 1 juillet 2026')
  })

  it('un type choisi n’est pas écrasé par le choix d’un événement ; groupes « En cours et à venir » puis « Passés »', async () => {
    const { user, dialog } = await openForm()
    await user.click(within(dialog).getByRole('radio', { name: 'Associatives' }))

    await user.click(within(dialog).getByRole('combobox', { name: 'Événement (facultatif)' }))
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Aucun événement', 'Forum', 'Kermesse'])
    const headings = [...document.querySelectorAll('[cmdk-group-heading]')].map((heading) => heading.textContent)
    expect(headings).toEqual(['En cours et à venir', 'Passés'])
    await user.click(screen.getByRole('option', { name: 'Kermesse' }))

    expect(within(dialog).getByRole('radio', { name: 'Associatives' })).toBeChecked()
    expect(within(dialog).getByText('Événement du 12 au 14 juin 2026')).toBeInTheDocument()
  })
})

describe('HourEntryForm — un et deux types (P2)', () => {
  it('un seul type : aucun champ Type, l’heure part avec ce type', async () => {
    types = [ASSOCIATIVES]
    last = null
    apiPost.mockResolvedValue({ data: { data: { source: 'entry', hourTypeId: 't-a', durationMinutes: 60 } as MyHoursItem } })
    const { user, dialog } = await openForm({ day: '2026-06-19' as OrgDay, start: '09:00', end: '10:00' })

    expect(within(dialog).queryByRole('radiogroup')).toBeNull()
    expect(within(dialog).queryByText("Type d'heures")).toBeNull()
    await user.click(save(dialog))
    expect(apiPost).toHaveBeenCalledWith('/me/hour-entries', expect.objectContaining({ hourTypeId: 't-a' }))
    expect(toastSuccess).toHaveBeenCalledWith('Déclaration enregistrée : 1h.')
  })

  it('deux types : boutons radio avec pastille, nom du type dans la confirmation', async () => {
    apiPost.mockResolvedValue({ data: { data: { source: 'entry', hourTypeId: 't-f', durationMinutes: 150 } as MyHoursItem } })
    const { user, dialog } = await openForm({ day: '2026-06-19' as OrgDay, start: '14:00', end: '16:30' })

    expect(within(dialog).getByRole('radiogroup', { name: "Type d'heures" })).toBeInTheDocument()
    await user.click(save(dialog))

    // 14:00 à Paris le 19 juin (UTC+2) : 12:00Z, quel que soit le fuseau du navigateur.
    expect(apiPost).toHaveBeenCalledWith('/me/hour-entries', {
      hourTypeId: 't-f',
      eventId: null,
      startTime: '2026-06-19T12:00:00.000Z',
      endTime: '2026-06-19T14:30:00.000Z',
      comment: null,
    })
    expect(toastSuccess).toHaveBeenCalledWith('Déclaration enregistrée : 2h30, Formation.')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('après enregistrement : Mes heures, la dernière déclaration et les vues admin sont relues', async () => {
    apiPost.mockResolvedValue({ data: { data: { source: 'entry', hourTypeId: 't-f', durationMinutes: 60 } as MyHoursItem } })
    const { user, dialog, queryClient } = await openForm({ day: '2026-06-19' as OrgDay, start: '14:00', end: '15:00' })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await user.click(save(dialog))

    await vi.waitFor(() => expect(toastSuccess).toHaveBeenCalled())
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey)
    expect(keys).toEqual(
      expect.arrayContaining([['me', 'hours'], ['me', 'hour-entries', 'last'], ['admin', 'hours'], ['admin', 'users']]),
    )
  })

  it('événement et commentaire partent avec la déclaration', async () => {
    apiPost.mockResolvedValue({ data: { data: { source: 'entry', hourTypeId: 't-a', durationMinutes: 60 } as MyHoursItem } })
    const { user, dialog } = await openForm({ eventId: 'e-forum', day: '2026-06-19' as OrgDay, start: '14:00', end: '15:00' })
    await user.type(within(dialog).getByRole('textbox', { name: 'Commentaire (facultatif)' }), '  Rangement  ')
    await user.click(save(dialog))

    expect(apiPost).toHaveBeenCalledWith('/me/hour-entries', expect.objectContaining({ eventId: 'e-forum', comment: 'Rangement' }))
  })
})

describe('HourEntryForm — retours en direct et motifs de blocage', () => {
  it('fin antérieure au début : « Se termine le lendemain », durée sur deux jours', async () => {
    apiPost.mockResolvedValue({ data: { data: { source: 'entry', hourTypeId: 't-f', durationMinutes: 180 } as MyHoursItem } })
    const { user, dialog } = await openForm({ day: '2026-06-18' as OrgDay, start: '22:00', end: '01:00' })

    expect(within(dialog).getByText(/Durée : 3h/)).toHaveTextContent('Se termine le lendemain à 01:00')
    await user.click(save(dialog))
    expect(apiPost).toHaveBeenCalledWith(
      '/me/hour-entries',
      expect.objectContaining({ startTime: '2026-06-18T20:00:00.000Z', endTime: '2026-06-18T23:00:00.000Z' }),
    )
  })

  it('fin pas encore passée : enregistrement désactivé avec son motif', async () => {
    // 12:00 à Paris : 11:00 → 13:00 n'est pas terminé.
    const { dialog } = await openForm({ start: '11:00', end: '13:00' })
    expect(blockingReason(dialog)).toBe('La fin doit être déjà passée : on déclare des heures faites.')
  })

  it('nuit du passage à l’heure d’hiver : 20:00 → 20:00 dure 25h, refusé avec son motif', async () => {
    vi.setSystemTime(new Date('2026-11-02T10:00:00Z'))
    const { dialog } = await openForm({ day: '2026-10-24' as OrgDay, start: '20:00', end: '20:00' })

    expect(within(dialog).getByText(/Durée : 25h/)).toHaveTextContent('Se termine le lendemain à 20:00')
    expect(blockingReason(dialog)).toBe('Une déclaration dure au plus 24h.')
  })

  it('jour du passage à l’heure d’été : durée calculée entre instants', async () => {
    vi.setSystemTime(new Date('2026-04-02T10:00:00Z'))
    const { dialog } = await openForm({ day: '2026-03-29' as OrgDay, start: '01:00', end: '04:00' })
    // 01:00 (UTC+1) → 04:00 (UTC+2) : deux heures, pas trois.
    expect(within(dialog).getByText(/Durée : 2h/)).toBeInTheDocument()
    expect(blockingReason(dialog)).toBeNull()
  })

  it('commentaire avec une tabulation (collée d’un tableur) : motif, aucun envoi', async () => {
    const { dialog } = await openForm({ day: '2026-06-19' as OrgDay, start: '14:00', end: '15:00' })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Commentaire (facultatif)' }), { target: { value: 'a\tb' } })
    expect(blockingReason(dialog)).toMatch(/^Le commentaire contient un caractère non autorisé/)
  })

  it('heure inexistante (02:30 le 29 mars à Paris) : motif nommant l’heure', async () => {
    vi.setSystemTime(new Date('2026-04-02T10:00:00Z'))
    const { dialog } = await openForm({ day: '2026-03-29' as OrgDay, start: '02:30', end: '04:00' })
    expect(blockingReason(dialog)).toBe("02:30 n'existe pas le 29/03/2026 (changement d'heure).")
  })
})

describe('HourEntryForm — refus du serveur', () => {
  /** Refus en forme étiquetée `{ error: { code, message[, details] } }`. */
  const reject = (status: number, error: object) => apiPost.mockRejectedValue({ response: { status, data: { error } } })

  it('chevauchement : message sous Début et Fin, bordure d’erreur sur les deux, aucun toast', async () => {
    reject(409, {
      message: 'Ces horaires chevauchent une heure déjà comptée. Modifiez le début ou la fin.',
      code: 'HOUR_ENTRY_OVERLAP',
      details: { startTime: '2026-06-12T12:00:00Z', endTime: '2026-06-12T14:00:00Z', eventName: 'Kermesse', source: 'entry' },
    })
    const { user, dialog } = await openForm({ day: '2026-06-12' as OrgDay, start: '13:00', end: '15:00' })
    await user.click(save(dialog))

    const message = 'Ces horaires chevauchent vos heures du 12 juin, 14:00–16:00 (Kermesse). Modifiez le début ou la fin.'
    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent(message)
    for (const name of ['Début', 'Fin']) {
      const field = within(dialog).getByRole('button', { name })
      expect(field).toHaveAttribute('aria-invalid', 'true')
      expect(field).toHaveAccessibleDescription(message)
    }
    expect(toastError).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('le message de chevauchement disparaît quand un horaire change', async () => {
    reject(409, { code: 'HOUR_ENTRY_OVERLAP', details: { startTime: '2026-06-12T12:00:00Z', endTime: '2026-06-12T14:00:00Z', eventName: null, source: 'booking' } })
    const { user, dialog } = await openForm({ day: '2026-06-12' as OrgDay, start: '13:00', end: '15:00' })
    await user.click(save(dialog))
    await within(dialog).findByRole('alert')

    await user.click(within(dialog).getByRole('button', { name: 'Fin' }))
    await user.click(within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '16' }))
    expect(within(dialog).queryByRole('alert')).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Début' })).not.toHaveAttribute('aria-invalid')
  })

  it('événement plus rattachable : message sous le champ, qui revient à « Aucun événement » ; le type proposé reste', async () => {
    reject(422, { message: 'Cet événement ne peut pas recevoir ces heures.', code: 'EVENT_NOT_ATTACHABLE' })
    // Forum : type Associatives ; dernière déclaration : Formation.
    const { user, dialog } = await openForm({ eventId: 'e-forum', day: '2026-06-12' as OrgDay, start: '13:00', end: '15:00' })
    await user.click(save(dialog))

    const field = within(dialog).getByRole('combobox', { name: 'Événement (facultatif)' })
    await vi.waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'))
    expect(field).toHaveAccessibleDescription('Cet événement ne peut pas recevoir ces heures.')
    expect(field).toHaveTextContent('Aucun événement')
    expect(within(dialog).getByRole('radio', { name: 'Associatives' })).toBeChecked()
    expect(toastError).not.toHaveBeenCalled()
  })

  it.each([
    ['HOUR_ENTRY_TOO_OLD', 'Date', ['Date']],
    ['HOUR_ENTRY_NOT_ENDED', 'Début et Fin', ['Début', 'Fin']],
  ])('refus %s : message sous %s, aucun toast', async (code, _label, fields) => {
    reject(422, { message: 'Refus nommé par le serveur.', code })
    const { user, dialog } = await openForm({ day: '2026-06-12' as OrgDay, start: '13:00', end: '15:00' })
    await user.click(save(dialog))

    await within(dialog).findByRole('alert')
    for (const name of fields) {
      const field = within(dialog).getByRole('button', { name })
      expect(field).toHaveAttribute('aria-invalid', 'true')
      expect(field).toHaveAccessibleDescription(expect.stringContaining('Refus nommé par le serveur.'))
    }
    expect(toastError).not.toHaveBeenCalled()
  })

  it('heure en conflit qui passe minuit : le jour de fin est écrit', async () => {
    reject(409, { code: 'HOUR_ENTRY_OVERLAP', details: { startTime: '2026-06-12T20:00:00Z', endTime: '2026-06-12T23:00:00Z', eventName: null, source: 'entry' } })
    const { user, dialog } = await openForm({ day: '2026-06-12' as OrgDay, start: '23:00', end: '23:30' })
    await user.click(save(dialog))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Ces horaires chevauchent vos heures du 12 juin, 22:00–13 juin 01:00. Modifiez le début ou la fin.',
    )
  })

  it('autre échec : toast R14, saisie conservée', async () => {
    reject(500, { code: 'INTERNAL_ERROR', message: 'Erreur interne' })
    const { user, dialog } = await openForm({ day: '2026-06-12' as OrgDay, start: '13:00', end: '15:00' })
    await user.click(save(dialog))

    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("L'enregistrement a échoué. Votre saisie est toujours à l'écran, réessayez."),
    )
    expect(within(dialog).getByRole('button', { name: 'Début' })).toHaveTextContent('13:00')
  })
})

describe('HourEntryForm — hôte', () => {
  it('sous md : panneau bas (Sheet) avec le même formulaire', async () => {
    media.mobile = true
    const { dialog } = await openForm()
    expect(dialog).toHaveClass('bottom-0')
    expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeInTheDocument()
  })

  it('chaque ouverture repart d’un formulaire vierge', async () => {
    const { user, dialog } = await openForm()
    await user.click(within(dialog).getByRole('button', { name: 'Début' }))
    await user.click(within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '09' }))
    expect(within(dialog).getByRole('button', { name: 'Début' })).toHaveTextContent('09:00')
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }))
    await user.click(screen.getByRole('button', { name: 'Ouvrir' }))

    const reopened = await screen.findByRole('dialog', { name: 'Déclarer des heures' })
    expect(within(reopened).getByRole('button', { name: 'Début' })).toHaveTextContent('Choisir une heure')
  })
})

/** Heure déclarée du 12 juin 2026, 14:00–16:00 à Paris, rattachée à la Kermesse. */
const ENTRY: MyHoursEntryItem = {
  source: 'entry',
  id: 'h-1',
  hourTypeId: 't-a',
  startTime: '2026-06-12T12:00:00.000Z',
  endTime: '2026-06-12T14:00:00.000Z',
  durationMinutes: 120,
  eventId: 'e-kermesse',
  eventName: 'Kermesse',
  comment: 'Rangement',
  changedByAdmin: null,
}

function Actions({ item }: { item: MyHoursEntryItem }) {
  const { openEdit, openDuplicate, requestDelete } = useHourEntryForm()
  return (
    <>
      <button onClick={() => openEdit(item)}>Modifier</button>
      <button onClick={() => openDuplicate(item)}>Dupliquer</button>
      <button onClick={() => requestDelete(item)}>Supprimer la ligne</button>
    </>
  )
}

async function renderHost(item: MyHoursEntryItem) {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  render(
    <QueryClientProvider client={queryClient}>
      <HourEntryFormProvider>
        <Actions item={item} />
      </HourEntryFormProvider>
    </QueryClientProvider>,
  )
  await vi.waitFor(() => expect(apiGet).toHaveBeenCalledTimes(3))
  return { user, invalidate }
}

async function openEdit(item: MyHoursEntryItem = ENTRY) {
  const host = await renderHost(item)
  await host.user.click(screen.getByRole('button', { name: 'Modifier' }))
  const dialog = await screen.findByRole('dialog', { name: 'Modifier la déclaration' })
  await vi.waitFor(() => expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeInTheDocument())
  return { ...host, dialog }
}

const putBody = () => apiPut.mock.calls[0][1] as Record<string, unknown>

describe('HourEntryForm — modification (story 29.7)', () => {
  it('titre, champs repris de l’heure, « Supprimer » isolé avant « Annuler » et « Enregistrer » (D3)', async () => {
    const { dialog } = await openEdit()

    expect(within(dialog).getByRole('combobox', { name: 'Événement (facultatif)' })).toHaveTextContent('Kermesse')
    expect(within(dialog).getByRole('radio', { name: 'Associatives' })).toBeChecked()
    expect(within(dialog).getByRole('button', { name: 'Date' })).toHaveTextContent('12 juin 2026')
    expect(within(dialog).getByRole('button', { name: 'Début' })).toHaveTextContent('14:00')
    expect(within(dialog).getByRole('button', { name: 'Fin' })).toHaveTextContent('16:00')
    expect(within(dialog).getByRole('textbox', { name: 'Commentaire (facultatif)' })).toHaveValue('Rangement')
    const footer = within(dialog).getByRole('button', { name: 'Enregistrer' }).parentElement as HTMLElement
    expect(within(footer).getAllByRole('button').map((b) => b.textContent)).toEqual(['Supprimer', 'Annuler', 'Enregistrer'])
  })

  it('heure modifiée par un administrateur : trace sans nom en tête du formulaire, à gauche du menu (FR98)', async () => {
    const { dialog } = await openEdit({ ...ENTRY, changedByAdmin: { kind: 'modified', at: '2026-06-13T08:00:00Z' } })

    const trace = within(dialog).getByText('Modifiée par un administrateur le 13 juin 2026')
    const menu = within(dialog).getByRole('button', { name: 'Autres actions' })
    expect(trace.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(dialog).not.toHaveTextContent(/Ajoutée par/)
  })

  it('heure déclarée par le membre lui-même : aucune trace', async () => {
    const { dialog } = await openEdit()
    expect(dialog).not.toHaveTextContent(/par un administrateur/)
  })

  it('heure double du passage à l’heure d’hiver, commentaire seul corrigé : instants d’origine renvoyés sans reconversion', async () => {
    vi.setSystemTime(new Date('2026-10-26T10:00:00Z'))
    // 01:30Z = second 02:30 du 25 octobre à Paris (CET) ; reconverti, il deviendrait 00:30Z.
    const night = { ...ENTRY, eventId: null, eventName: null, startTime: '2026-10-25T01:30:00.000Z', endTime: '2026-10-25T03:00:00.000Z', durationMinutes: 90 }
    apiPut.mockResolvedValue({ data: { data: night } })
    const { user, dialog } = await openEdit(night)

    expect(within(dialog).getByRole('button', { name: 'Début' })).toHaveTextContent('02:30')
    expect(within(dialog).getByText('Durée : 1h30')).toBeInTheDocument()
    await user.type(within(dialog).getByRole('textbox', { name: 'Commentaire (facultatif)' }), ' du soir')
    await user.click(save(dialog))

    await vi.waitFor(() => expect(apiPut).toHaveBeenCalled())
    expect(apiPut.mock.calls[0][0]).toBe('/me/hour-entries/h-1')
    expect(putBody()).toEqual({
      hourTypeId: 't-a',
      eventId: null,
      startTime: '2026-10-25T01:30:00.000Z',
      endTime: '2026-10-25T03:00:00.000Z',
      comment: 'Rangement du soir',
    })
  })

  it('heure créée hors du formulaire, finissant le même jour avant son heure de début (heure double) : renvoyée telle quelle', async () => {
    vi.setSystemTime(new Date('2026-10-26T10:00:00Z'))
    // 00:45Z = 02:45 CEST, 01:15Z = 02:15 CET, le 25 octobre : 30 min, fin murale < début.
    const fold = { ...ENTRY, eventId: null, eventName: null, startTime: '2026-10-25T00:45:00.000Z', endTime: '2026-10-25T01:15:00.000Z', durationMinutes: 30 }
    apiPut.mockResolvedValue({ data: { data: fold } })
    const { user, dialog } = await openEdit(fold)

    expect(within(dialog).getByText('Durée : 0h30')).toBeInTheDocument()
    expect(within(dialog).queryByText(/lendemain/)).toBeNull()
    await user.click(save(dialog))
    await vi.waitFor(() => expect(apiPut).toHaveBeenCalled())
    expect(putBody()).toMatchObject({ startTime: fold.startTime, endTime: fold.endTime })
  })

  it('seul le début change : la fin garde son instant', async () => {
    apiPut.mockResolvedValue({ data: { data: ENTRY } })
    const { user, dialog } = await openEdit()

    await user.click(within(dialog).getByRole('button', { name: 'Début' }))
    await user.click(within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '13' }))
    await user.click(within(screen.getByRole('listbox', { name: 'Minutes' })).getByRole('option', { name: '00' }))
    await user.click(save(dialog))
    await vi.waitFor(() => expect(apiPut).toHaveBeenCalled())
    expect(putBody()).toMatchObject({ startTime: '2026-06-12T11:00:00.000Z', endTime: ENTRY.endTime })
  })

  it('seule la date change : les deux bornes sont reconverties sur le nouveau jour', async () => {
    apiPut.mockResolvedValue({ data: { data: ENTRY } })
    const { user, dialog } = await openEdit()

    await user.click(within(dialog).getByRole('button', { name: 'Date' }))
    await user.click(within(screen.getByRole('grid')).getByText('11'))
    await user.click(save(dialog))
    await vi.waitFor(() => expect(apiPut).toHaveBeenCalled())
    expect(putBody()).toMatchObject({ startTime: '2026-06-11T12:00:00.000Z', endTime: '2026-06-11T14:00:00.000Z' })
  })

  it('événement que /me/events ne propose plus (dépublié, désinvité) : affiché, choisi et renvoyé tel quel', async () => {
    events = [FORUM]
    apiPut.mockResolvedValue({ data: { data: ENTRY } })
    const { user, dialog } = await openEdit()

    expect(within(dialog).getByRole('combobox', { name: 'Événement (facultatif)' })).toHaveTextContent('Kermesse')
    await user.click(save(dialog))
    await vi.waitFor(() => expect(apiPut).toHaveBeenCalled())
    expect(putBody()).toMatchObject({ eventId: 'e-kermesse' })
  })

  it('succès : toast, fermeture, mêmes relectures que la création', async () => {
    apiPut.mockResolvedValue({ data: { data: ENTRY } })
    const { user, dialog, invalidate } = await openEdit()
    await user.click(save(dialog))

    await vi.waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Déclaration modifiée.'))
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
      expect.arrayContaining([['me', 'hours'], ['me', 'hour-entries', 'last'], ['admin', 'hours'], ['admin', 'users']]),
    )
  })

  it('déclaration supprimée entre-temps (404) : toast du serveur, fermeture, heures relues', async () => {
    const message = "Cette déclaration n'existe plus : elle a été supprimée entre-temps, votre modification n'a pas été enregistrée."
    apiPut.mockRejectedValue({ response: { status: 404, data: { error: { code: 'HOUR_ENTRY_NOT_FOUND', message } } } })
    const { user, dialog, invalidate } = await openEdit()
    await user.click(save(dialog))

    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith(message))
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
      expect.arrayContaining([['me', 'hours'], ['me', 'hour-entries', 'last'], ['admin', 'hours'], ['admin', 'users']]),
    )
  })
})

describe('HourEntryForm — type supprimé ailleurs, compteur du commentaire (smoke run Epic 29)', () => {
  it('refus 404 HOUR_TYPE_NOT_FOUND : sélection vidée, motif sous le champ, aucun basculement silencieux ni toast', async () => {
    const EXTRA: HourType = { id: 't-x', name: 'Extra', code: 'X', color: 'rose', isDefault: false }
    types = [ASSOCIATIVES, FORMATION, EXTRA]
    last = { hourTypeId: 't-x', durationMinutes: 60 }
    apiPost.mockImplementation(async () => {
      // Supprimé dans un autre onglet : la liste relue ne le contient plus.
      types = [ASSOCIATIVES, FORMATION]
      throw { response: { status: 404, data: { error: { code: 'HOUR_TYPE_NOT_FOUND', message: "Ce type d'heures n'existe plus." } } } }
    })
    const { user, dialog, queryClient } = await openForm({ start: '09:00' })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    expect(within(dialog).getByRole('radio', { name: 'Extra' })).toBeChecked()

    await user.click(save(dialog))
    await vi.waitFor(() => expect(within(dialog).getByText('Le type choisi a été supprimé, choisissez-en un autre.')).toBeInTheDocument())
    expect(within(dialog).queryByRole('radio', { name: 'Extra' })).toBeNull()
    for (const radio of within(dialog).getAllByRole('radio')) expect(radio).not.toBeChecked()
    expect(blockingReason(dialog)).toBe("Choisissez un type d'heures.")
    // « Enregistrer » se désactive : le focus va au premier type restant, pas à la page.
    expect(within(dialog).getByRole('radio', { name: 'Associatives' })).toHaveFocus()
    // Les heures du type supprimé ont été reclassées : totaux et légendes sont relus.
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
      expect.arrayContaining([['me', 'hours'], ['me', 'hour-entries', 'last']]),
    )
    expect(toastError).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('radio', { name: 'Formation' }))
    expect(within(dialog).queryByText(/a été supprimé/)).toBeNull()
    expect(blockingReason(dialog)).toBeNull()
  })

  it('commentaire : annonce polie à l’approche puis à l’atteinte de la limite, rien avant', async () => {
    const { dialog } = await openForm()
    const comment = within(dialog).getByRole('textbox', { name: 'Commentaire (facultatif)' })
    const live = () => dialog.querySelector('p.sr-only[aria-live="polite"]')

    fireEvent.change(comment, { target: { value: 'a'.repeat(449) } })
    expect(live()).toHaveTextContent(/^$/)
    fireEvent.change(comment, { target: { value: 'a'.repeat(450) } })
    expect(live()).toHaveTextContent('Moins de 50 caractères restants.')
    fireEvent.change(comment, { target: { value: 'a'.repeat(500) } })
    expect(live()).toHaveTextContent("Limite de 500 caractères atteinte : la suite n'est pas prise en compte.")
  })
})

describe('HourEntryForm — suppression (story 29.7)', () => {
  const relit = [['me', 'hours'], ['me', 'hour-entries', 'last'], ['admin', 'hours'], ['admin', 'users']]

  /** Nombre maximal de dialogues présents en même temps, observé à chaque mutation du DOM. */
  function watchDialogs() {
    let max = 0
    const observer = new MutationObserver(() => {
      max = Math.max(max, document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      return max
    }
  }

  it.each([false, true])('« Supprimer » ferme le formulaire, puis la confirmation s’ouvre seule ; confirmer supprime et relit (mobile : %s)', async (mobile) => {
    media.mobile = mobile
    apiDelete.mockResolvedValue({})
    const { user, dialog, invalidate } = await openEdit()
    expect(dialog.classList.contains('bottom-0')).toBe(mobile)
    const stop = watchDialogs()
    await user.click(within(dialog).getByRole('button', { name: 'Supprimer' }))

    const confirm = await screen.findByRole('alertdialog', { name: 'Supprimer cette déclaration ?' })
    expect(stop()).toBe(1)
    expect(confirm).toHaveAccessibleDescription("La déclaration du 12 juin (2h, Associatives) sera retirée de vos heures.")
    await user.click(within(confirm).getByRole('button', { name: 'Supprimer' }))

    await vi.waitFor(() => expect(apiDelete).toHaveBeenCalledWith('/me/hour-entries/h-1'))
    await vi.waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Déclaration supprimée.'))
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(expect.arrayContaining(relit))
  })

  it('nom de type nommé entre parenthèses, sans élision', async () => {
    const { user } = await renderHost({ ...ENTRY, hourTypeId: 't-f' })
    await user.click(screen.getByRole('button', { name: 'Supprimer la ligne' }))
    expect(await screen.findByRole('alertdialog', { name: 'Supprimer cette déclaration ?' })).toHaveAccessibleDescription(
      'La déclaration du 12 juin (2h, Formation) sera retirée de vos heures.',
    )
  })

  it('un seul type : la phrase ne nomme pas le type', async () => {
    types = [ASSOCIATIVES]
    const { user } = await renderHost(ENTRY)
    await user.click(screen.getByRole('button', { name: 'Supprimer la ligne' }))

    expect(await screen.findByRole('alertdialog', { name: 'Supprimer cette déclaration ?' })).toHaveAccessibleDescription(
      'La déclaration du 12 juin (2h) sera retirée de vos heures.',
    )
  })

  it('échec : toast R14, la confirmation reste ouverte ; déjà supprimée (404) : toast du serveur, fermeture', async () => {
    apiDelete.mockRejectedValueOnce({ response: { status: 500, data: { error: 'Erreur interne' } } })
    const { user, invalidate } = await renderHost(ENTRY)
    await user.click(screen.getByRole('button', { name: 'Supprimer la ligne' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Supprimer cette déclaration ?' })

    await user.click(within(confirm).getByRole('button', { name: 'Supprimer' }))
    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('La suppression a échoué. La déclaration est toujours dans vos heures, réessayez.'),
    )
    expect(confirm).toBeInTheDocument()

    const gone = "Cette déclaration n'existe plus : elle avait déjà été supprimée, il n'y a rien d'autre à faire."
    apiDelete.mockRejectedValueOnce({ response: { status: 404, data: { error: { code: 'HOUR_ENTRY_NOT_FOUND', message: gone } } } })
    await user.click(within(confirm).getByRole('button', { name: 'Supprimer' }))
    await vi.waitFor(() => expect(toastError).toHaveBeenLastCalledWith(gone))
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(expect.arrayContaining(relit))
  })
})

describe('HourEntryForm — duplication (story 29.7)', () => {
  const expectDuplicate = async (dialog: HTMLElement) => {
    expect(within(dialog).getByRole('combobox', { name: 'Événement (facultatif)' })).toHaveTextContent('Kermesse')
    expect(within(dialog).getByRole('radio', { name: 'Associatives' })).toBeChecked()
    // Date laissée vide (D8) : la même date chevaucherait l'original ; motif affiché, focus sur elle.
    const date = within(dialog).getByRole('button', { name: 'Date' })
    expect(date).not.toHaveTextContent('juin')
    expect(within(dialog).getByText('Choisissez la date de la copie.')).toBeInTheDocument()
    expect(save(dialog)).toBeDisabled()
    await vi.waitFor(() => expect(date).toHaveFocus())
    expect(within(dialog).getByRole('button', { name: 'Début' })).toHaveTextContent('14:00')
    expect(within(dialog).getByRole('button', { name: 'Fin' })).toHaveTextContent('16:00')
    expect(within(dialog).getByRole('textbox', { name: 'Commentaire (facultatif)' })).toHaveValue('Rangement')
    expect(within(dialog).queryByRole('button', { name: 'Supprimer' })).toBeNull()
    expect([apiPost, apiPut, apiDelete].map((fn) => fn.mock.calls.length)).toEqual([0, 0, 0])
  }

  it.each([false, true])('depuis le menu du formulaire : création préremplie, date vide et focalisée, rien d’écrit ; la date choisie, « Enregistrer » crée une nouvelle heure (mobile : %s)', async (mobile) => {
    media.mobile = mobile
    // 20 juin, 20:00 à Paris : 14:00–16:00 du jour est passé.
    vi.setSystemTime(new Date('2026-06-20T18:00:00Z'))
    apiPost.mockResolvedValue({ data: { data: { ...ENTRY, id: 'h-2' } } })
    const { user, dialog } = await openEdit()
    await user.click(within(dialog).getByRole('button', { name: 'Autres actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Dupliquer pour une autre date' }))

    const created = await screen.findByRole('dialog', { name: 'Déclarer des heures' })
    await expectDuplicate(created)

    await user.click(within(created).getByRole('button', { name: 'Date' }))
    await user.click(within(await screen.findByRole('grid')).getByText('20'))
    await vi.waitFor(() => expect(save(created)).toBeEnabled())
    await user.click(save(created))
    await vi.waitFor(() => expect(apiPost).toHaveBeenCalled())
    expect(apiPost.mock.calls[0][1]).toEqual({
      hourTypeId: 't-a',
      eventId: 'e-kermesse',
      startTime: '2026-06-20T12:00:00.000Z',
      endTime: '2026-06-20T14:00:00.000Z',
      comment: 'Rangement',
    })
    expect(apiPut).not.toHaveBeenCalled()
  })

  it('depuis la liste : même formulaire prérempli, rien d’écrit', async () => {
    const { user } = await renderHost(ENTRY)
    await user.click(screen.getByRole('button', { name: 'Dupliquer' }))
    await expectDuplicate(await screen.findByRole('dialog', { name: 'Déclarer des heures' }))
  })

  it('événement plus proposé par /me/events : la copie part sur « Aucun événement »', async () => {
    events = [FORUM]
    const { user } = await renderHost(ENTRY)
    await user.click(screen.getByRole('button', { name: 'Dupliquer' }))
    const dialog = await screen.findByRole('dialog', { name: 'Déclarer des heures' })
    expect(within(dialog).getByRole('combobox', { name: 'Événement (facultatif)' })).toHaveTextContent('Aucun événement')
  })
})

describe('HourEntryForm — focus après suppression (P18)', () => {
  const SECOND: MyHoursEntryItem = { ...ENTRY, id: 'h-2' }

  function Rows({ items }: { items: MyHoursEntryItem[] }) {
    const { requestDelete, open } = useHourEntryForm()
    return (
      <>
        {items.map((item) => (
          <button key={item.id} data-hour-entry-actions onClick={() => requestDelete(item)}>
            {`Actions ${item.id}`}
          </button>
        ))}
        <button data-hour-entry-declare onClick={() => open()}>
          Déclarer des heures
        </button>
      </>
    )
  }

  async function deleteRow(items: MyHoursEntryItem[], row: string) {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <HourEntryFormProvider>
          <Rows items={items} />
        </HourEntryFormProvider>
      </QueryClientProvider>,
    )
    await vi.waitFor(() => expect(apiGet).toHaveBeenCalledTimes(3))
    await user.click(screen.getByRole('button', { name: row }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Supprimer cette déclaration ?' })
    await user.click(within(confirm).getByRole('button', { name: 'Supprimer' }))
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  }

  const outcomes = {
    'suppression réussie': () => apiDelete.mockResolvedValue({}),
    'déjà supprimée (404)': () =>
      apiDelete.mockRejectedValue({ response: { status: 404, data: { error: { code: 'HOUR_ENTRY_NOT_FOUND', message: 'Déjà supprimée.' } } } }),
  }

  it.each(Object.entries(outcomes))('%s : le focus passe au ⋯ de la ligne suivante', async (_label, arrange) => {
    arrange()
    await deleteRow([ENTRY, SECOND], 'Actions h-1')
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Actions h-2' })).toHaveFocus())
  })

  it.each(Object.entries(outcomes))('%s : plus aucune ligne après, le focus va à « Déclarer des heures »', async (_label, arrange) => {
    arrange()
    await deleteRow([ENTRY], 'Actions h-1')
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Déclarer des heures' })).toHaveFocus())
  })
})

describe('HourEntryForm — type refusé, liste relue en échec (P2)', () => {
  it('404 HOUR_TYPE_NOT_FOUND : le type refusé quitte la sélection sans attendre la relecture, même si elle échoue', async () => {
    const EXTRA: HourType = { id: 't-x', name: 'Extra', code: 'X', color: 'rose', isDefault: false }
    types = [ASSOCIATIVES, FORMATION, EXTRA]
    last = { hourTypeId: 't-x', durationMinutes: 60 }
    apiPost.mockImplementation(async () => {
      apiGet.mockImplementation(async (url: string) => {
        if (url === '/me/hour-types') throw { response: { status: 500, data: {} } }
        return { data: { data: url === '/me/hour-entries/last' ? last : events } }
      })
      throw { response: { status: 404, data: { error: { code: 'HOUR_TYPE_NOT_FOUND', message: "Ce type d'heures n'existe plus." } } } }
    })
    const { user, dialog } = await openForm({ start: '09:00' })
    expect(within(dialog).getByRole('radio', { name: 'Extra' })).toBeChecked()

    await user.click(save(dialog))
    await vi.waitFor(() => expect(within(dialog).getByText('Le type choisi a été supprimé, choisissez-en un autre.')).toBeInTheDocument())
    expect(within(dialog).queryByRole('radio', { name: 'Extra' })).toBeNull()
    for (const radio of within(dialog).getAllByRole('radio')) expect(radio).not.toBeChecked()
    expect(save(dialog)).toBeDisabled()
  })

  it('second refus avec relecture toujours en échec : le premier type refusé ne revient pas', async () => {
    const EXTRA: HourType = { id: 't-x', name: 'Extra', code: 'X', color: 'rose', isDefault: false }
    const AUTRE: HourType = { id: 't-y', name: 'Autre', code: 'Y', color: 'amber', isDefault: false }
    types = [ASSOCIATIVES, FORMATION, EXTRA, AUTRE]
    last = { hourTypeId: 't-x', durationMinutes: 60 }
    apiPost.mockImplementation(async () => {
      apiGet.mockImplementation(async (url: string) => {
        if (url === '/me/hour-types') throw { response: { status: 500, data: {} } }
        return { data: { data: url === '/me/hour-entries/last' ? last : events } }
      })
      throw { response: { status: 404, data: { error: { code: 'HOUR_TYPE_NOT_FOUND', message: "Ce type d'heures n'existe plus." } } } }
    })
    const { user, dialog } = await openForm({ start: '09:00' })

    await user.click(save(dialog))
    await vi.waitFor(() => expect(within(dialog).queryByRole('radio', { name: 'Extra' })).toBeNull())
    await user.click(within(dialog).getByRole('radio', { name: 'Autre' }))
    await user.click(save(dialog))
    await vi.waitFor(() => expect(within(dialog).queryByRole('radio', { name: 'Autre' })).toBeNull())
    expect(within(dialog).queryByRole('radio', { name: 'Extra' })).toBeNull()
    expect(within(dialog).getAllByRole('radio')).toHaveLength(2)
  })
})
