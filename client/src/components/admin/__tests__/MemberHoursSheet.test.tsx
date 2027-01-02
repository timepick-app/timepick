import { useState } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { AdminHoursEntryItem, AdminHoursItem, AdminMemberHours, Exercise, HourType } from '@timepick/shared'
import type { MemberEvent } from '@/types/member'
import { setOrgTimezone } from '@/lib/orgTime'
import { AddHoursSheet, MemberHoursSheet } from '../MemberHoursSheet'

// Radix Popover / Select s'appuient sur des API absentes de jsdom.
beforeAll(() => {
  for (const [name, value] of [
    ['releasePointerCapture', vi.fn()],
    ['hasPointerCapture', () => false],
    ['scrollIntoView', vi.fn()],
  ] as const) {
    if (!(name in HTMLElement.prototype)) Object.defineProperty(HTMLElement.prototype, name, { value, configurable: true })
  }
})

const { toastSuccess, toastError } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: toastError } }))
vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

import api from '@/services/api'

const apiGet = vi.mocked(api.get)
const apiPost = vi.mocked(api.post)
const apiPut = vi.mocked(api.put)
const apiDelete = vi.mocked(api.delete)

const ASSOCIATIVES: HourType = { id: 't-a', name: 'Associatives', code: 'A', color: 'blue', isDefault: true }
const FORMATION: HourType = { id: 't-f', name: 'Formation', code: 'F', color: 'teal', isDefault: false }
const EXERCISE: Exercise = { id: 'x-1', name: '2025-2026', startsOn: '2025-09-01', endsOn: '2026-08-31', isReference: true, isEnded: false }
const CAMILLE = { id: 'u-cam', name: 'Camille Martin' }

const RECENT: AdminHoursEntryItem = {
  source: 'entry',
  id: 'h-recent',
  hourTypeId: 't-a',
  startTime: '2026-06-18T12:00:00.000Z',
  endTime: '2026-06-18T14:00:00.000Z',
  durationMinutes: 120,
  eventId: null,
  eventName: null,
  comment: 'Fiche papier',
  status: 'validated',
  revision: 2,
  review: null,
  rejectionReason: null,
  lastChange: { kind: 'modified', at: '2026-06-19T08:00:00.000Z', by: { firstName: 'Jean', lastName: 'Admin' } },
}
const ORPHAN: AdminHoursEntryItem = {
  ...RECENT,
  id: 'h-orphan',
  startTime: '2026-06-10T08:00:00.000Z',
  endTime: '2026-06-10T09:00:00.000Z',
  durationMinutes: 60,
  comment: null,
  hourTypeId: 't-f',
  lastChange: { kind: 'created', at: '2026-06-10T10:00:00.000Z', by: null },
}
const ITEMS: AdminHoursItem[] = [
  RECENT,
  {
    source: 'booking',
    id: 'b-1',
    hourTypeId: 't-a',
    startTime: '2026-06-15T08:00:00.000Z',
    endTime: '2026-06-15T10:00:00.000Z',
    durationMinutes: 120,
    eventId: 'evt-kermesse',
    eventName: 'Kermesse',
    isAbsent: true,
  },
  ORPHAN,
]
const FORUM: MemberEvent = {
  uuid: 'evt-forum',
  name: 'Forum',
  startDate: '2026-06-01T07:00:00Z',
  endDate: '2026-06-01T16:00:00Z',
  myBookingCount: 0,
  isUpcoming: false,
  hourTypeId: 't-f',
}

let recent: AdminHoursEntryItem
let unvalidatedElsewhere: AdminHoursEntryItem[]
let validationEnabled: boolean

function serve() {
  apiGet.mockImplementation(async (url: string) => {
    if (url === '/me/hour-types') return { data: { data: [ASSOCIATIVES, FORMATION] } }
    if (url === `/admin/users/${CAMILLE.id}/hours`) {
      const hours: AdminMemberHours = { exercise: EXERCISE, hourTypes: [ASSOCIATIVES, FORMATION], totals: [], items: ITEMS.map((item) => (item.id === RECENT.id ? recent : item)), unvalidatedElsewhere }
      return { data: { data: hours } }
    }
    if (url === '/admin/hours/validation') return { data: { data: { enabled: validationEnabled, pendingEntries: 0 } } }
    if (url === `/admin/users/${CAMILLE.id}/events`) return { data: { data: [FORUM] } }
    if (url === `/admin/users/${CAMILLE.id}/hour-entries/last`) return { data: { data: null } }
    if (url === '/admin/users?limit=1000') {
      return {
        data: {
          users: [{ id: CAMILLE.id, email: 'camille@example.com', firstName: 'Camille', lastName: 'Martin', role: 'user', createdAt: '' }],
          pagination: { page: 1, limit: 1000, total: 1, totalPages: 1 },
        },
      }
    }
    throw new Error(`URL inattendue : ${url}`)
  })
}

function renderWith(ui: React.ReactNode) {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
  return { user }
}

async function openPanel() {
  const host = renderWith(<MemberHoursSheet member={CAMILLE} exercise={EXERCISE} onClose={vi.fn()} />)
  const sheet = await screen.findByRole('dialog', { name: 'Heures de Camille Martin' })
  await within(sheet).findByText('Fiche papier')
  return { ...host, sheet }
}

/** Lignes de la liste, dans l'ordre affiché. */
const listRows = (sheet: HTMLElement) => within(sheet).getAllByRole('listitem')

const menuOf = (row: HTMLElement) => within(row).getByRole('button', { name: /^Actions de la déclaration/ })

beforeEach(() => {
  setOrgTimezone('Europe/Paris')
  vi.useFakeTimers({ shouldAdvanceTime: true }).setSystemTime(new Date('2026-06-20T10:00:00Z'))
  apiGet.mockReset()
  apiPost.mockReset()
  apiPut.mockReset()
  apiDelete.mockReset()
  toastSuccess.mockReset()
  toastError.mockReset()
  recent = RECENT
  unvalidatedElsewhere = []
  validationEnabled = true
  serve()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('MemberHoursSheet — liste', () => {
  it('toutes les heures de l’exercice, du plus récent au plus ancien, avec origine, type, « Absent », commentaire, auteur et date', async () => {
    const { sheet } = await openPanel()

    expect(within(sheet).getByText('2025-2026')).toBeInTheDocument()
    const [recent, booking, orphan] = listRows(sheet)
    expect(recent).toHaveTextContent('Déclaration')
    expect(recent).toHaveTextContent('Associatives')
    expect(recent).toHaveTextContent('Fiche papier')
    expect(recent).toHaveTextContent('Modifiée par Jean Admin le 19 juin 2026')
    expect(recent).toHaveTextContent('2h')
    expect(booking).toHaveTextContent('Créneau')
    expect(booking).toHaveTextContent('Kermesse')
    expect(booking).toHaveTextContent('Absent')
    expect(within(booking).getByRole('link', { name: 'Kermesse' })).toHaveAttribute('href', '/admin/events/evt-kermesse/edit')
    expect(orphan).toHaveTextContent('Ajoutée par un compte supprimé le 10 juin 2026')
  })

  it('Modifier et Supprimer sur les seules heures déclarées, sans duplication', async () => {
    const { user, sheet } = await openPanel()
    const [recent, booking, orphan] = listRows(sheet)

    expect(within(booking).queryByRole('button', { name: /^Actions/ })).toBeNull()
    expect(menuOf(orphan)).toBeInTheDocument()
    await user.click(menuOf(recent))
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Refuser…', 'Modifier', 'Supprimer'])
  })
})

describe('MemberHoursSheet — formulaire et confirmation dans le panneau', () => {
  it('Modifier : le formulaire remplace la liste dans le même panneau, auteur nommé en tête ; Retour rend la liste et le focus', async () => {
    const { user, sheet } = await openPanel()
    const trigger = menuOf(listRows(sheet)[0])
    await user.click(trigger)
    await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))

    await within(sheet).findByRole('heading', { name: 'Modifier la déclaration' })
    expect(screen.getAllByRole('dialog')).toEqual([sheet])
    expect(within(sheet).queryByRole('listitem')).toBeNull()
    expect(within(sheet.querySelector('form') as HTMLElement).getByText('Modifiée par Jean Admin le 19 juin 2026')).toBeInTheDocument()
    expect(within(sheet).getByText(/^Heures de Camille Martin\./)).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: 'Dupliquer' })).toBeNull()
    await vi.waitFor(() => expect(document.activeElement?.id).toMatch(/^hour-entry-/))

    await user.click(within(sheet).getByRole('button', { name: 'Retour' }))
    await within(sheet).findByText('Fiche papier')
    await vi.waitFor(() => expect(menuOf(listRows(sheet)[0])).toHaveFocus())
  })

  it('Enregistrer : PUT sur la route admin de l’heure, retour à la liste', async () => {
    apiPut.mockResolvedValue({ data: { data: RECENT } })
    const { user, sheet } = await openPanel()
    await user.click(menuOf(listRows(sheet)[0]))
    await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))
    const comment = await within(sheet).findByRole('textbox', { name: 'Commentaire (facultatif)' })

    await user.type(comment, ' corrigée')
    await user.click(within(sheet).getByRole('button', { name: 'Enregistrer' }))

    await vi.waitFor(() => expect(apiPut).toHaveBeenCalled())
    expect(apiPut.mock.calls[0][0]).toBe('/admin/hour-entries/h-recent')
    expect(apiPut.mock.calls[0][1]).toMatchObject({ comment: 'Fiche papier corrigée', hourTypeId: 't-a', revision: 2 })
    expect(await within(sheet).findByText('Fiche papier')).toBeInTheDocument()
    expect(toastSuccess).toHaveBeenCalledWith('Déclaration de Camille Martin modifiée.')
  })

  it('chevauchement : la phrase nomme le membre, pas « vos heures »', async () => {
    apiPut.mockRejectedValue(
      Object.assign(new Error('409'), {
        isAxiosError: true,
        response: {
          status: 409,
          data: { error: { code: 'HOUR_ENTRY_OVERLAP', details: { startTime: '2026-06-15T08:00:00Z', endTime: '2026-06-15T10:00:00Z', eventName: 'Kermesse', source: 'booking' } } },
        },
      }),
    )
    const { user, sheet } = await openPanel()
    await user.click(menuOf(listRows(sheet)[0]))
    await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))
    await user.type(await within(sheet).findByRole('textbox', { name: 'Commentaire (facultatif)' }), '!')
    await user.click(within(sheet).getByRole('button', { name: 'Enregistrer' }))

    expect(
      await within(sheet).findByText('Ces horaires chevauchent les heures de Camille Martin du 15 juin, 10:00–12:00 (Kermesse). Modifiez la date ou les horaires.'),
    ).toBeInTheDocument()
  })

  it.each([
    ['depuis le menu de la liste', false],
    ['depuis le pied du formulaire', true],
  ])('Supprimer %s : la confirmation remplace le contenu du même panneau ; confirmer supprime par la route admin', async (_label, fromForm) => {
    apiDelete.mockResolvedValue({})
    const { user, sheet } = await openPanel()
    await user.click(menuOf(listRows(sheet)[0]))
    if (fromForm) {
      await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))
      await user.click(await within(sheet).findByRole('button', { name: 'Supprimer' }))
    } else {
      await user.click(await screen.findByRole('menuitem', { name: 'Supprimer' }))
    }

    await within(sheet).findByRole('heading', { name: 'Supprimer cette déclaration ?' })
    // Même panneau, annoncé comme confirmation destructive ; aucun dialogue par-dessus.
    await vi.waitFor(() => expect(screen.getAllByRole('alertdialog')).toEqual([sheet]))
    expect(screen.queryAllByRole('dialog')).toEqual([])
    expect(sheet).toHaveAccessibleName('Supprimer cette déclaration ?')
    expect(within(sheet).getByText("La déclaration du 18 juin, 14:00–16:00 (2h, Associatives) sera retirée des heures de Camille Martin.")).toBeInTheDocument()
    await vi.waitFor(() => expect(within(sheet).getByRole('button', { name: 'Annuler' })).toHaveFocus())

    await user.click(within(sheet).getByRole('button', { name: 'Supprimer' }))

    await vi.waitFor(() => expect(apiDelete).toHaveBeenCalledWith('/admin/hour-entries/h-recent', { params: { revision: 2 } }))
    expect(await within(sheet).findByRole('heading', { name: 'Heures de Camille Martin' })).toBeInTheDocument()
    expect(sheet).toHaveAttribute('role', 'dialog')
    expect(toastSuccess).toHaveBeenCalledWith('Déclaration de Camille Martin supprimée.')
  })
})

describe('MemberHoursSheet — relectures et échecs', () => {
  const hoursRequests = () => apiGet.mock.calls.filter(([url]) => url === `/admin/users/${CAMILLE.id}/hours`).length
  const apiError = (status: number, code: string) =>
    Object.assign(new Error(String(status)), { isAxiosError: true, response: { status, data: { error: { code, message: 'refus' } } } })

  async function openConfirmation() {
    const host = await openPanel()
    await host.user.click(menuOf(listRows(host.sheet)[0]))
    await host.user.click(await screen.findByRole('menuitem', { name: 'Supprimer' }))
    await within(host.sheet).findByRole('heading', { name: 'Supprimer cette déclaration ?' })
    return host
  }

  it('après un enregistrement, les heures du membre sont relues', async () => {
    apiPut.mockResolvedValue({ data: { data: RECENT } })
    const { user, sheet } = await openPanel()
    const before = hoursRequests()
    await user.click(menuOf(listRows(sheet)[0]))
    await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))
    await user.type(await within(sheet).findByRole('textbox', { name: 'Commentaire (facultatif)' }), '!')
    await user.click(within(sheet).getByRole('button', { name: 'Enregistrer' }))

    await vi.waitFor(() => expect(hoursRequests()).toBeGreaterThan(before))
  })

  it('modification refusée car déclaration supprimée entre-temps (404) : les heures du membre sont relues', async () => {
    apiPut.mockRejectedValue(apiError(404, 'HOUR_ENTRY_NOT_FOUND'))
    const { user, sheet } = await openPanel()
    const before = hoursRequests()
    await user.click(menuOf(listRows(sheet)[0]))
    await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))
    await user.type(await within(sheet).findByRole('textbox', { name: 'Commentaire (facultatif)' }), '!')
    await user.click(within(sheet).getByRole('button', { name: 'Enregistrer' }))

    await vi.waitFor(() => expect(hoursRequests()).toBeGreaterThan(before))
  })

  it('après une suppression, les heures du membre sont relues', async () => {
    apiDelete.mockResolvedValue({})
    const { user, sheet } = await openConfirmation()
    const before = hoursRequests()

    await user.click(within(sheet).getByRole('button', { name: 'Supprimer' }))

    await vi.waitFor(() => expect(hoursRequests()).toBeGreaterThan(before))
  })

  it('échec de suppression : toast nommant le membre, la confirmation reste', async () => {
    apiDelete.mockRejectedValue(apiError(500, 'INTERNAL_ERROR'))
    const { user, sheet } = await openConfirmation()

    await user.click(within(sheet).getByRole('button', { name: 'Supprimer' }))

    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('La suppression a échoué. La déclaration est toujours dans les heures de Camille Martin, réessayez.'),
    )
    expect(within(sheet).getByRole('heading', { name: 'Supprimer cette déclaration ?' })).toBeInTheDocument()
  })

  it('déclaration déjà supprimée (404) : retour à la liste', async () => {
    apiDelete.mockRejectedValue(apiError(404, 'HOUR_ENTRY_NOT_FOUND'))
    const { user, sheet } = await openConfirmation()

    await user.click(within(sheet).getByRole('button', { name: 'Supprimer' }))

    expect(await within(sheet).findByRole('heading', { name: 'Heures de Camille Martin' })).toBeInTheDocument()
    expect(toastError).toHaveBeenCalled()
  })

  it('déclaration changée depuis l’affichage (409) : retour à la liste, dit au-dessus d’elle', async () => {
    apiDelete.mockRejectedValue(apiError(409, 'HOUR_ENTRY_CHANGED'))
    const { user, sheet } = await openConfirmation()
    await user.click(within(sheet).getByRole('button', { name: 'Supprimer' }))
    expect(await within(sheet).findByRole('alert')).toHaveTextContent("La déclaration n'a pas été supprimée")
    expect(within(sheet).getByRole('heading', { name: 'Heures de Camille Martin' })).toBeInTheDocument()
  })

  it('rouverte avant la relecture, l’heure part avec sa nouvelle révision', async () => {
    apiPut.mockImplementation(async (_url, body) => ({ data: { data: { ...RECENT, comment: (body as { comment: string }).comment, revision: 3 } } }))
    const { user, sheet } = await openPanel()
    const edit = async () => {
      await user.click(menuOf(listRows(sheet)[0]))
      await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))
      await user.type(within(sheet).getByRole('textbox', { name: 'Commentaire (facultatif)' }), '!')
      await user.click(within(sheet).getByRole('button', { name: 'Enregistrer' }))
      await within(sheet).findByRole('heading', { name: 'Heures de Camille Martin' })
    }
    // La relecture n'aboutit pas.
    apiGet.mockImplementation(() => new Promise(() => {}))
    await edit()
    await edit()
    expect(apiPut.mock.calls.map(([, body]) => (body as { revision: number }).revision)).toEqual([2, 3])
  })

  it('événement plus rattachable : les événements DU MEMBRE sont relus', async () => {
    apiPut.mockRejectedValue(apiError(422, 'EVENT_NOT_ATTACHABLE'))
    const { user, sheet } = await openPanel()
    const eventRequests = () => apiGet.mock.calls.filter(([url]) => url === `/admin/users/${CAMILLE.id}/events`).length
    await user.click(menuOf(listRows(sheet)[0]))
    await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))
    await user.type(await within(sheet).findByRole('textbox', { name: 'Commentaire (facultatif)' }), '!')
    await vi.waitFor(() => expect(eventRequests()).toBe(1))

    await user.click(within(sheet).getByRole('button', { name: 'Enregistrer' }))

    await vi.waitFor(() => expect(eventRequests()).toBe(2))
    expect(apiGet).not.toHaveBeenCalledWith('/me/events')
  })
})

describe('MemberHoursSheet — validation', () => {
  const JEAN = { firstName: 'Jean', lastName: 'Admin' }
  const REJECTED: AdminHoursEntryItem = {
    ...RECENT,
    status: 'rejected',
    rejectionReason: 'Mauvaise date\nVoir la fiche',
    review: { at: '2026-06-19T09:00:00.000Z', by: JEAN },
  }
  const stale = (code: string, message: string, status = 409) =>
    Object.assign(new Error(code), { isAxiosError: true, response: { status, data: { error: { code, message } } } })
  const openMenu = async (host: Awaited<ReturnType<typeof openPanel>>, index = 0) => {
    await host.user.click(menuOf(listRows(host.sheet)[index]))
    return (await screen.findAllByRole('menuitem')).map((item) => item.textContent)
  }

  it('statut, motif en entier et décision nommée ; le menu ne propose que ce qui change l’heure', async () => {
    recent = REJECTED
    const host = await openPanel()
    const [row, , validated] = listRows(host.sheet)

    expect(row).toHaveTextContent('Refusée')
    expect(row).toHaveTextContent('Motif du refus : Mauvaise date Voir la fiche')
    expect(row).toHaveTextContent('Refusée par Jean Admin le 19 juin 2026')
    expect(validated).not.toHaveTextContent(/En attente|Refusée|Validée/)
    expect(await openMenu(host)).toEqual(['Valider', 'Modifier', 'Supprimer'])
  })

  it('en attente : valider et refuser ; l’ancien motif est rappelé', async () => {
    recent = { ...RECENT, status: 'pending', rejectionReason: 'Mauvaise date' }
    const host = await openPanel()

    expect(listRows(host.sheet)[0]).toHaveTextContent('En attente')
    expect(listRows(host.sheet)[0]).toHaveTextContent('Motif du refus précédent : Mauvaise date')
    expect(await openMenu(host)).toEqual(['Valider', 'Refuser…', 'Modifier', 'Supprimer'])
  })

  it('réglage désactivé : une heure validée ne se refuse plus', async () => {
    validationEnabled = false
    const host = await openPanel()
    await vi.waitFor(async () => {
      expect(await openMenu(host)).toEqual(['Modifier', 'Supprimer'])
    })
  })

  it.each(['rejected', 'pending'] as const)('valider une heure %s hors de l’exercice : révision envoyée, ligne retirée, où la revoir, focus sur « Ajouter des heures »', async (status) => {
    unvalidatedElsewhere = [{ ...REJECTED, status, id: 'h-old', revision: 5, comment: null, startTime: '2020-06-13T08:00:00.000Z', endTime: '2020-06-13T10:00:00.000Z' }]
    apiPost.mockImplementation(async () => {
      unvalidatedElsewhere = []
      return { data: { data: { validated: 1, failures: [] } } }
    })
    const { user, sheet } = await openPanel()
    const section = within(sheet).getByRole('region', { name: 'À traiter hors de cet exercice' })
    await user.click(menuOf(within(section).getByRole('listitem')))
    await user.click(await screen.findByRole('menuitem', { name: 'Valider' }))

    await vi.waitFor(() => expect(within(sheet).queryByText('À traiter hors de cet exercice')).toBeNull())
    expect(apiPost).toHaveBeenCalledWith('/admin/hour-entries/validation', { entries: [{ id: 'h-old', revision: 5 }] })
    expect(toastSuccess).toHaveBeenCalledWith(
      'Déclaration de Camille Martin validée.',
      expect.objectContaining({ description: expect.stringContaining('Heures → Déclarations') }),
    )
    await vi.waitFor(() => expect(within(sheet).getByRole('button', { name: 'Ajouter des heures' })).toHaveFocus())
  })

  it('validation refusée pour chevauchement : raison et heure en conflit au-dessus de la liste, aucun succès annoncé', async () => {
    recent = REJECTED
    apiPost.mockResolvedValue({
      data: {
        data: {
          validated: 0,
          failures: [
            {
              id: RECENT.id,
              code: 'HOUR_ENTRY_OVERLAP',
              message: 'Cette déclaration chevauche une heure déjà comptée.',
              conflict: { startTime: '2026-06-18T13:00:00Z', endTime: '2026-06-18T15:00:00Z', eventName: 'Kermesse', source: 'booking', status: 'validated' },
            },
          ],
        },
      },
    })
    const host = await openPanel()
    await openMenu(host)
    await host.user.click(screen.getByRole('menuitem', { name: 'Valider' }))

    expect(await within(host.sheet).findByRole('alert')).toHaveTextContent(
      "La déclaration n'a pas été validéeElle chevauche une heure déjà comptée, le 18 juin, 15:00–17:00 (Kermesse). Corrigez l'une des deux, ou refusez celle qui est en trop.",
    )
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it('refuser remplace la liste dans le panneau ; motif obligatoire, envoyé élagué avec la révision', async () => {
    apiPost.mockResolvedValue({ data: { data: REJECTED } })
    const host = await openPanel()
    await openMenu(host)
    await host.user.click(screen.getByRole('menuitem', { name: 'Refuser…' }))

    expect(host.sheet).toHaveAccessibleName('Refuser cette déclaration ?')
    expect(host.sheet).toHaveAccessibleDescription(
      'La déclaration du 18 juin, 14:00–16:00 (2h, Associatives) sera retirée des heures de Camille Martin. Le motif lui sera envoyé par e-mail et montré dans « Mes heures ».',
    )
    const reason = within(host.sheet).getByRole('textbox', { name: 'Motif du refus' })
    await vi.waitFor(() => expect(reason).toHaveFocus())
    const submit = within(host.sheet).getByRole('button', { name: 'Refuser' })
    await host.user.type(reason, '  ')
    expect(submit).toBeDisabled()
    expect(submit).toHaveAccessibleDescription('Écrivez le motif : le membre en a besoin pour corriger sa déclaration.')
    await host.user.type(reason, 'Mauvaise date ')
    await host.user.click(submit)

    await within(host.sheet).findByRole('heading', { name: 'Heures de Camille Martin' })
    expect(apiPost).toHaveBeenCalledWith('/admin/hour-entries/h-recent/rejection', { revision: 2, reason: 'Mauvaise date' })
    expect(toastSuccess).toHaveBeenCalledWith('Déclaration de Camille Martin refusée.')
  })

  const openForm = async (entry: AdminHoursEntryItem) => {
    recent = entry
    const host = await openPanel()
    await openMenu(host)
    await host.user.click(screen.getByRole('menuitem', { name: 'Modifier' }))
    const button = (name: string) => within(host.sheet).getByRole('button', { name })
    return { ...host, button }
  }
  const CONFLICT = { startTime: '2026-06-18T13:00:00Z', endTime: '2026-06-18T15:00:00Z', eventName: 'Kermesse', source: 'booking', status: 'validated' }

  it('fenêtre : mêmes décisions que le menu, selon le statut', async () => {
    const pending = await openForm({ ...RECENT, status: 'pending' })
    for (const name of ['Supprimer', 'Refuser', 'Annuler', 'Valider']) expect(pending.button(name)).toBeEnabled()
    expect(within(pending.sheet).queryByRole('button', { name: 'Enregistrer' })).toBeNull()
  })

  it('fenêtre d’une heure refusée : ni Refuser ni Enregistrer ; d’une heure validée : Refuser et Enregistrer', async () => {
    const rejected = await openForm(REJECTED)
    expect(rejected.button('Valider')).toBeEnabled()
    expect(within(rejected.sheet).queryByRole('button', { name: 'Refuser' })).toBeNull()
    await rejected.user.click(rejected.button('Annuler'))

    await rejected.user.click(menuOf(listRows(rejected.sheet)[2]))
    await rejected.user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))
    expect(rejected.button('Refuser')).toBeEnabled()
    expect(rejected.button('Enregistrer')).toBeDisabled()
    expect(within(rejected.sheet).queryByRole('button', { name: 'Valider' })).toBeNull()
  })

  it('« Valider » sans changement : décision envoyée avec la révision, retour à la liste', async () => {
    apiPost.mockResolvedValue({ data: { data: { validated: 1, failures: [] } } })
    const { user, sheet, button } = await openForm(REJECTED)
    await user.click(button('Valider'))

    await within(sheet).findByRole('heading', { name: 'Heures de Camille Martin' })
    expect(apiPost).toHaveBeenCalledWith('/admin/hour-entries/validation', { entries: [{ id: 'h-recent', revision: 2 }] })
    expect(apiPut).not.toHaveBeenCalled()
    expect(toastSuccess).toHaveBeenCalledWith('Déclaration de Camille Martin validée.')
  })

  it('menu : « Valider » une autre heure pendant une validation le dit, sans rien envoyer', async () => {
    let answer!: (value: unknown) => void
    apiPost.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    recent = { ...RECENT, status: 'pending' }
    unvalidatedElsewhere = [{ ...REJECTED, id: 'h-old', comment: null, startTime: '2020-06-13T08:00:00.000Z', endTime: '2020-06-13T10:00:00.000Z' }]
    const { user, sheet } = await openPanel()
    const validateRow = async (row: HTMLElement) => {
      await user.click(menuOf(row))
      await user.click(await screen.findByRole('menuitem', { name: 'Valider' }))
    }
    const [old, current] = listRows(sheet)
    await validateRow(current)
    await vi.waitFor(() => expect(apiPost).toHaveBeenCalledTimes(1))
    await validateRow(old)

    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "La déclaration n'a pas été validée. Une autre déclaration est en cours de validation : attendez qu'elle se termine.",
      ),
    )
    expect(apiPost).toHaveBeenCalledTimes(1)
    answer({ data: { data: { validated: 1, failures: [] } } })
    await vi.waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Déclaration de Camille Martin validée.'))
    await validateRow(old)
    await vi.waitFor(() => expect(apiPost).toHaveBeenCalledTimes(2))
  })

  it('« Retour » attend la fin de la validation : elle fermerait un formulaire ouvert entre-temps', async () => {
    let answer!: (value: unknown) => void
    apiPost.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const { user, sheet, button } = await openForm(REJECTED)
    await user.click(button('Valider'))
    expect(button('Retour')).toBeDisabled()
    answer({ data: { data: { validated: 1, failures: [] } } })
    await within(sheet).findByRole('heading', { name: 'Heures de Camille Martin' })
  })

  it('hors ligne, validation d’une ligne en attente : le formulaire d’une autre reste utilisable, et le quitter n’y renonce pas', async () => {
    apiPost.mockResolvedValue({ data: { data: { validated: 1, failures: [] } } })
    recent = { ...RECENT, status: 'pending' }
    const { user, sheet } = await openPanel()
    try {
      onlineManager.setOnline(false)
      await user.click(menuOf(listRows(sheet)[0]))
      await user.click(await screen.findByRole('menuitem', { name: 'Valider' }))
      await within(sheet).findByText(/^Vous êtes hors ligne/)

      await user.click(menuOf(listRows(sheet)[2]))
      await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }))
      expect(within(sheet).queryByText(/^Vous êtes hors ligne/)).toBeNull()
      expect(within(sheet).getByRole('textbox', { name: 'Commentaire (facultatif)' })).toBeEnabled()
      await user.click(within(sheet).getByRole('button', { name: 'Retour' }))
      expect(within(sheet).getByText(/^Vous êtes hors ligne/)).toBeInTheDocument()
    } finally {
      onlineManager.setOnline(true)
    }
    await vi.waitFor(() => expect(apiPost).toHaveBeenCalledWith('/admin/hour-entries/validation', { entries: [{ id: 'h-recent', revision: 2 }] }))
  })

  it('« Valider » après un changement : enregistre, le dit ; « Refuser » attend', async () => {
    apiPut.mockResolvedValue({ data: { data: { ...RECENT, comment: 'Fiche papier!' } } })
    const { user, sheet, button } = await openForm({ ...RECENT, status: 'pending' })
    await user.type(within(sheet).getByRole('textbox', { name: 'Commentaire (facultatif)' }), '!')
    expect(button('Refuser')).toBeDisabled()
    expect(button('Refuser')).toHaveAccessibleDescription('Validez ou annulez vos modifications pour refuser.')
    await user.click(button('Valider'))

    await vi.waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Déclaration de Camille Martin modifiée et validée.'))
    expect(apiPost).not.toHaveBeenCalled()
  })

  it('« Valider » une heure en chevauchement : la fenêtre reste ouverte, l’heure en conflit est sous les horaires', async () => {
    apiPost.mockResolvedValue({
      data: { data: { validated: 0, failures: [{ id: RECENT.id, code: 'HOUR_ENTRY_OVERLAP', message: 'x', conflict: CONFLICT }] } },
    })
    const { user, sheet, button } = await openForm(REJECTED)
    await user.click(button('Valider'))

    expect(await within(sheet).findByRole('alert')).toHaveTextContent('Ces horaires chevauchent les heures de Camille Martin du 18 juin, 15:00–17:00 (Kermesse)')
    expect(button('Valider')).toBeEnabled()
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it('« Refuser » depuis la fenêtre ouvre la saisie du motif', async () => {
    const { user, sheet, button } = await openForm({ ...RECENT, status: 'pending' })
    await user.click(button('Refuser'))
    await vi.waitFor(() => expect(within(sheet).getByRole('textbox', { name: 'Motif du refus' })).toHaveFocus())
  })

  it('échec du refus : motif gardé, message dans le panneau', async () => {
    apiPost.mockRejectedValue(new Error('500'))
    const host = await openPanel()
    await openMenu(host)
    await host.user.click(screen.getByRole('menuitem', { name: 'Refuser…' }))
    await host.user.type(within(host.sheet).getByRole('textbox', { name: 'Motif du refus' }), 'Mauvaise date')
    await host.user.click(within(host.sheet).getByRole('button', { name: 'Refuser' }))

    expect(await within(host.sheet).findByRole('alert')).toBeInTheDocument()
    expect(within(host.sheet).getByRole('textbox', { name: 'Motif du refus' })).toHaveValue('Mauvaise date')
  })

  it('refus d’une heure déjà refusée : retour à la liste, dit sans parler d’échec', async () => {
    recent = { ...RECENT, status: 'pending' }
    apiPost.mockRejectedValue(stale('HOUR_ENTRY_ALREADY_REVIEWED', 'Cette déclaration est déjà refusée.'))
    const host = await openPanel()
    await openMenu(host)
    await host.user.click(screen.getByRole('menuitem', { name: 'Refuser…' }))
    await host.user.type(within(host.sheet).getByRole('textbox', { name: 'Motif du refus' }), 'x')
    await host.user.click(within(host.sheet).getByRole('button', { name: 'Refuser' }))
    expect(await within(host.sheet).findByRole('alert')).toHaveTextContent(/^La déclaration de Camille Martin est déjà refusée18 juin, 14:00–16:00\.$/)
  })

  it.each([
    ['formulaire de modification', 'Modifier'],
    ['refus', 'Refuser…'],
  ])('%s périmé (409) : retour à la liste, message lisible au-dessus', async (_label, action) => {
    recent = { ...RECENT, status: 'pending' }
    const message = 'Cette déclaration a été modifiée ou traitée entre-temps : elle est maintenant validée.'
    apiPut.mockRejectedValue(stale('HOUR_ENTRY_CHANGED', message))
    apiPost.mockRejectedValue(stale('HOUR_ENTRY_CHANGED', message))
    const host = await openPanel()
    await openMenu(host)
    await host.user.click(screen.getByRole('menuitem', { name: action }))
    if (action === 'Modifier') {
      expect(host.sheet).toHaveAccessibleDescription(/attend votre décision\.$/)
      await host.user.type(within(host.sheet).getByRole('textbox', { name: 'Commentaire (facultatif)' }), '!')
      await host.user.click(within(host.sheet).getByRole('button', { name: 'Valider' }))
    } else {
      await host.user.type(within(host.sheet).getByRole('textbox', { name: 'Motif du refus' }), 'x')
      await host.user.click(within(host.sheet).getByRole('button', { name: 'Refuser' }))
    }

    expect(await within(host.sheet).findByRole('alert')).toHaveTextContent(
      `${action === 'Modifier' ? "La modification n'a pas été enregistrée" : "La déclaration n'a pas été refusée"}${message}`,
    )
    expect(host.sheet).toHaveAccessibleName('Heures de Camille Martin')
    expect(toastError).not.toHaveBeenCalled()
  })
})

describe('AddHoursSheet — ajout depuis l’en-tête', () => {
  it('sans membre : champs suivants désactivés, rattachés à leur motif qui les précède ; « Enregistrer » bloqué avec son motif', async () => {
    renderWith(<AddHoursSheet open onClose={vi.fn()} />)
    const sheet = await screen.findByRole('dialog', { name: 'Ajouter des heures' })
    const motif = within(sheet).getByText("Choisissez d'abord un membre : les champs suivants dépendent de lui.")

    for (const field of [
      within(sheet).getByRole('combobox', { name: 'Événement (facultatif)' }),
      within(sheet).getByRole('button', { name: 'Date' }),
      within(sheet).getByRole('button', { name: 'Début' }),
      within(sheet).getByRole('button', { name: 'Fin' }),
      within(sheet).getByRole('textbox', { name: 'Commentaire (facultatif)' }),
    ]) {
      expect(field).toBeDisabled()
      expect(field.getAttribute('aria-describedby')?.split(' ')).toContain(motif.id)
      expect(motif.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    for (const radio of within(sheet).getAllByRole('radio')) expect(radio).toBeDisabled()
    // Le groupe du type est rattaché au même motif que les autres champs (constat 34).
    expect(within(sheet).getByRole('radiogroup', { name: "Type d'heures" }).getAttribute('aria-describedby')?.split(' ')).toContain(motif.id)
    const save = within(sheet).getByRole('button', { name: 'Enregistrer' })
    expect(save).toBeDisabled()
    expect(document.getElementById(save.getAttribute('aria-describedby') ?? '')).toHaveTextContent('Choisissez un membre pour continuer.')
  })

  it('membre choisi : champs actifs, événements de CE membre proposés, déclaration envoyée pour lui', async () => {
    apiPost.mockResolvedValue({ data: { data: { ...RECENT, id: 'h-new' } } })
    const { user } = renderWith(<AddHoursSheet open onClose={vi.fn()} />)
    const sheet = await screen.findByRole('dialog', { name: 'Ajouter des heures' })

    await user.click(within(sheet).getByRole('combobox', { name: 'Membre' }))
    // L'e-mail suit le nom (homonymes distingués) et la recherche le trouve.
    await user.type(await screen.findByRole('combobox', { name: 'Rechercher un membre' }), 'camille@ex')
    const option = await screen.findByRole('option', { name: /^Camille Martin/ })
    expect(option).toHaveTextContent('camille@example.com')
    await user.click(option)
    expect(within(sheet).getByRole('combobox', { name: 'Membre' })).toHaveTextContent('Camille Martin · camille@example.com')

    expect(within(sheet).queryByText(/Choisissez d'abord un membre/)).toBeNull()
    const event = within(sheet).getByRole('combobox', { name: 'Événement (facultatif)' })
    await vi.waitFor(() => expect(event).toBeEnabled())
    await user.click(event)
    await vi.waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Aucun événement', 'Forum']))
    expect(apiGet).toHaveBeenCalledWith(`/admin/users/${CAMILLE.id}/events`)
    await user.click(screen.getByRole('option', { name: 'Forum' }))

    await user.click(within(sheet).getByRole('button', { name: 'Début' }))
    await user.click(within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '09' }))
    await user.click(within(screen.getByRole('listbox', { name: 'Minutes' })).getByRole('option', { name: '00' }))
    await user.click(within(sheet).getByRole('button', { name: 'Fin' }))
    await user.click(within(screen.getByRole('listbox', { name: 'Heures' })).getByRole('option', { name: '10' }))
    await user.click(within(screen.getByRole('listbox', { name: 'Minutes' })).getByRole('option', { name: '00' }))
    await user.click(within(sheet).getByRole('button', { name: 'Enregistrer' }))

    await vi.waitFor(() => expect(apiPost).toHaveBeenCalled())
    expect(apiPost.mock.calls[0][0]).toBe(`/admin/users/${CAMILLE.id}/hour-entries`)
    expect(apiPost.mock.calls[0][1]).toMatchObject({ eventId: 'evt-forum', hourTypeId: 't-f' })
    await vi.waitFor(() => expect(toastSuccess).toHaveBeenCalledWith(expect.stringMatching(/^Déclaration de Camille Martin enregistrée : /)))
  })
})

describe('Panneaux ouverts par programme : focus rendu à la fermeture', () => {
  function Host() {
    const [open, setOpen] = useState(false)
    const [member, setMember] = useState<typeof CAMILLE | null>(null)
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Ajouter des heures</button>
        <button type="button" onClick={() => setMember(CAMILLE)}>Camille</button>
        <AddHoursSheet open={open} onClose={() => setOpen(false)} />
        <MemberHoursSheet member={member} exercise={EXERCISE} onClose={() => setMember(null)} />
      </>
    )
  }

  it('ajout depuis l’en-tête puis panneau d’un membre : Échap rend le focus au bouton qui l’a ouvert', async () => {
    const { user } = renderWith(<Host />)
    const add = screen.getByRole('button', { name: 'Ajouter des heures' })
    add.focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('dialog', { name: 'Ajouter des heures' })
    await user.keyboard('{Escape}')
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(add).toHaveFocus()

    const camille = screen.getByRole('button', { name: 'Camille' })
    camille.focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('dialog', { name: 'Heures de Camille Martin' })
    await user.keyboard('{Escape}')
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(camille).toHaveFocus()
  })

  it('ouvreur disparu pendant que le panneau est ouvert (dernière heure supprimée) : focus sur le repère fourni', async () => {
    function Gone() {
      const [member, setMember] = useState<typeof CAMILLE | null>(null)
      const [rowShown, setRowShown] = useState(true)
      return (
        <>
          <button type="button">Repère</button>
          {rowShown && <button type="button" onClick={() => setMember(CAMILLE)}>Camille</button>}
          <button type="button" onClick={() => setRowShown(false)}>Retirer la ligne</button>
          <MemberHoursSheet
            member={member}
            exercise={EXERCISE}
            onClose={() => setMember(null)}
            focusFallback={() => screen.getByRole('button', { name: 'Repère' })}
          />
        </>
      )
    }
    const { user } = renderWith(<Gone />)
    const camille = screen.getByRole('button', { name: 'Camille' })
    camille.focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('dialog', { name: 'Heures de Camille Martin' })
    // La ligne quitte le tableau pendant que le panneau est ouvert.
    fireEvent.click(screen.getByRole('button', { name: 'Retirer la ligne', hidden: true }))
    expect(camille).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Repère' })).toHaveFocus()
  })
})
