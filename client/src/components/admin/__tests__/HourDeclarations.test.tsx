import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { HourType, DeclaredHourEntry } from '@timepick/shared'
import { setOrgTimezone } from '@/lib/orgTime'
import { HourDeclarations } from '../HourDeclarations'

const { toastSuccess, media } = vi.hoisted(() => ({ toastSuccess: vi.fn(), media: { narrow: false } }))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: vi.fn() } }))
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => media.narrow }))
vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

import api from '@/services/api'

const apiGet = vi.mocked(api.get)
const apiPost = vi.mocked(api.post)
const apiPut = vi.mocked(api.put)
const apiDelete = vi.mocked(api.delete)

const TYPES: HourType[] = [
  { id: 't-a', name: 'Associatives', code: 'A', color: 'blue', isDefault: true },
  { id: 't-f', name: 'Formation', code: 'F', color: 'teal', isDefault: false },
]
const YEAR = new Date().getUTCFullYear()
const pendingEntry = (n: number, firstName: string, over: Partial<DeclaredHourEntry> = {}): DeclaredHourEntry => ({
  source: 'entry',
  id: `h-${n}`,
  hourTypeId: 't-a',
  startTime: new Date(Date.UTC(YEAR, 0, 1 + n, 9)).toISOString(),
  endTime: new Date(Date.UTC(YEAR, 0, 1 + n, 11)).toISOString(),
  durationMinutes: 120,
  eventId: null,
  eventName: null,
  comment: null,
  status: 'pending',
  revision: n,
  review: null,
  rejectionReason: null,
  lastChange: { kind: 'created', at: new Date(Date.UTC(YEAR, 0, 2 + n)).toISOString(), by: { firstName, lastName: null } },
  member: { id: `u-${firstName}`, firstName, lastName: 'Martin' },
  ...over,
})

let queue: DeclaredHourEntry[]
let validationEnabled: boolean
/** Paramètres de la dernière lecture des déclarations. */
const lastParams = () => apiGet.mock.calls.filter(([url]) => url === '/admin/hour-entries').at(-1)?.[1]?.params
let queryClient: QueryClient
const onOpenMember = vi.fn()

async function open() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <HourDeclarations onOpenMember={onOpenMember} />
    </QueryClientProvider>,
  )
  await screen.findByRole('heading', { name: 'Déclarations' })
  return userEvent.setup()
}
const validateButton = (name: string) => screen.getByRole('button', { name: new RegExp(`^Valider la déclaration (de |d')${name}`) })
const rejectButton = (name: string) => screen.getByRole('button', { name: new RegExp(`^Refuser la déclaration (de |d')${name}`) })

beforeEach(() => {
  setOrgTimezone('Europe/Paris')
  vi.clearAllMocks()
  media.narrow = false
  queue = [
    pendingEntry(1, 'Alice', { eventName: 'Kermesse', comment: 'Montage', rejectionReason: 'Mauvaise date', lastChange: { kind: 'modified', at: `${YEAR}-01-04T09:00:00Z`, by: { firstName: 'Alice', lastName: 'Martin' } } }),
    pendingEntry(2, 'Bruno', { hourTypeId: 't-f' }),
    pendingEntry(3, 'Chloé'),
  ]
  validationEnabled = true
  apiGet.mockImplementation(async (url: string, config?: { params?: Record<string, string | number | undefined> }) => {
    if (url === '/me/config/polling-interval') return { data: { data: { interval: 0 } } }
    if (url === '/me/hour-types') return { data: { data: TYPES } }
    if (url.endsWith('/events')) return { data: { data: [] } }
    if (url.endsWith('/hour-entries/last')) return { data: { data: null } }
    const read = url.match(/^\/admin\/hour-entries\/(h-\d+)$/)
    if (read) return { data: { data: queue.find(({ id }) => id === read[1]) } }
    if (url === '/admin/hours/validation') return { data: { data: { enabled: validationEnabled, pendingEntries: 0 } } }
    const { status, search = '', page = 1, limit = 10 } = config?.params ?? {}
    const found = queue.filter(
      (entry) =>
        (!status || String(status).split(',').includes(entry.status)) &&
        `${entry.member.firstName} ${entry.member.lastName}`.toLowerCase().includes(String(search).toLowerCase()),
    )
    const start = (Number(page) - 1) * Number(limit)
    return { data: { data: { hourTypes: TYPES, total: found.length, entries: found.slice(start, start + Number(limit)) } } }
  })
  // Valide tout ce qui est envoyé.
  apiPost.mockImplementation(async (_url, body) => {
    const ids = (body as { entries: Array<{ id: string }> }).entries.map(({ id }) => id)
    queue = queue.filter(({ id }) => !ids.includes(id))
    return { data: { data: { validated: ids.length, failures: [] } } }
  })
})

describe('HourDeclarations', () => {
  it.each([false, true])('tout ce qu’il faut pour décider est à l’écran, ordre du serveur (écran étroit : %s)', async (narrow) => {
    media.narrow = narrow
    await open()

    const [, alice, bruno, chloe] = screen.getAllByRole('row')
    for (const text of ['Alice Martin', `2 janv. ${YEAR}`, '10:00', '2h', 'Associatives', 'Kermesse', 'Montage', `Modifiée par le membre le 4 janvier ${YEAR}`, 'Motif du refus précédent : Mauvaise date']) {
      expect(alice).toHaveTextContent(text)
    }
    expect(bruno).toHaveTextContent('Formation')
    expect(bruno).not.toHaveTextContent('Modifiée')
    expect(chloe).toHaveTextContent('Chloé')
    expect(screen.getByRole('button', { name: "Valider la déclaration d'Alice Martin du 2 janvier, 10:00–12:00" })).toBeEnabled()
  })

  it('ouverte sur les heures en attente, la plus ancienne d’abord ; rien à valider : la vue le dit, le filtre reste', async () => {
    queue = [pendingEntry(1, 'Alice', { status: 'rejected' })]
    const user = await open()
    expect(lastParams()).toEqual({ status: 'pending', search: '', sort: 'startTime', order: 'asc', page: 1, limit: 10 })
    expect(screen.getByText('Aucune heure à valider.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Effacer le filtre Statut' }))
    expect(await screen.findByText('Refusée')).toBeInTheDocument()
    expect(lastParams()).toEqual(expect.objectContaining({ status: undefined, order: 'desc' }))
  })

  it('tous statuts : statut écrit, et seules les décisions qui changent l’heure', async () => {
    const review = { at: `${YEAR}-01-05T09:00:00Z`, by: { firstName: 'Paul', lastName: 'Admin' } }
    queue = [
      pendingEntry(1, 'Alice'),
      pendingEntry(2, 'Bruno', { status: 'rejected', rejectionReason: 'Doublon', review }),
      pendingEntry(3, 'Chloé', { status: 'validated', review }),
    ]
    const user = await open()
    expect(screen.queryByText('En attente', { selector: 'tbody *' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Effacer le filtre Statut' }))
    await screen.findByText('Validée')

    const [, alice, bruno, chloe] = screen.getAllByRole('row')
    const decisions = (row: HTMLElement) => within(row).getAllByRole('button', { name: /^(Refuser|Valider)/ }).map((button) => button.textContent)
    expect(decisions(alice)).toEqual(['Refuser', 'Valider'])
    expect(decisions(bruno)).toEqual(['Valider'])
    expect(decisions(chloe)).toEqual(['Refuser'])
    expect(bruno).toHaveTextContent('Motif du refus : Doublon')
    expect(bruno).toHaveTextContent(`Refusée par Paul Admin le 5 janvier ${YEAR}`)
    // « Tout sélectionner » ne prend que ce qui peut être validé.
    await user.click(screen.getByRole('checkbox', { name: 'Sélectionner les déclarations de la page' }))
    expect(screen.getByRole('toolbar')).toHaveTextContent('2 déclarations sélectionnées')
    expect(within(chloe).queryByRole('checkbox')).toBeNull()
  })

  it('validation désactivée : ouverte sur tous les statuts, une heure validée ne se refuse plus', async () => {
    validationEnabled = false
    queue = [pendingEntry(1, 'Alice', { status: 'validated' })]
    await open()
    expect(await screen.findByText('Validée')).toBeInTheDocument()
    // Une seule lecture, déjà sans filtre : le tableau ne change pas sous les yeux.
    const reads = apiGet.mock.calls.filter(([url]) => url === '/admin/hour-entries')
    expect(reads.map(([, config]) => config?.params)).toEqual([expect.objectContaining({ status: undefined, order: 'desc' })])
    expect(screen.queryByRole('button', { name: /^Refuser/ })).toBeNull()
  })

  it('recherche sans résultat en attente : la vue propose tous les statuts', async () => {
    queue = [pendingEntry(1, 'Alice'), pendingEntry(2, 'Bruno', { status: 'rejected' })]
    const user = await open()
    await user.type(screen.getByRole('searchbox', { name: 'Rechercher un membre…' }), 'Bruno')
    expect(await screen.findByText('Aucune déclaration en attente pour cette recherche.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Chercher dans tous les statuts' }))
    expect(await screen.findByText('Bruno Martin')).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'Rechercher un membre…' })).toHaveValue('Bruno')
    expect(screen.getByRole('heading', { name: 'Déclarations' })).toHaveFocus()
  })

  it('tri et page demandés au serveur ; trier ramène à la première page', async () => {
    queue = Array.from({ length: 12 }, (_, i) => pendingEntry(i + 1, `M${i + 1}`))
    const user = await open()
    await user.click(screen.getByRole('button', { name: 'Page suivante' }))
    expect(await screen.findByText('M11 Martin')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Durée' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Décroissant' }))
    await vi.waitFor(() => expect(lastParams()).toEqual(expect.objectContaining({ sort: 'durationMinutes', order: 'desc', page: 1 })))
  })

  it('valider une ligne : révision affichée envoyée, ligne retirée, focus sur le titre', async () => {
    const user = await open()
    await user.click(validateButton('Bruno'))

    const title = screen.getByRole('heading', { name: 'Déclarations' })
    await vi.waitFor(() => expect(title).toHaveFocus())
    expect(title).toHaveAccessibleDescription('2 déclarations')
    expect(apiPost).toHaveBeenCalledWith('/admin/hour-entries/validation', { entries: [{ id: 'h-2', revision: 2 }] })
    expect(toastSuccess).toHaveBeenCalledWith('Déclaration de Bruno Martin validée.')
  })

  it('recherche : gardée tant qu’elle trouve une déclaration, effacée quand la dernière trouvée est traitée', async () => {
    queue = [pendingEntry(1, 'Alice'), pendingEntry(2, 'Alice'), pendingEntry(3, 'Bruno')]
    const user = await open()
    const search = screen.getByRole('searchbox', { name: 'Rechercher un membre…' })
    await user.type(search, 'Alice')
    await vi.waitFor(() => expect(screen.queryByText('Bruno Martin')).toBeNull())

    await user.click(screen.getAllByRole('button', { name: /^Valider la déclaration d'Alice/ })[0])
    await vi.waitFor(() => expect(screen.getAllByRole('button', { name: /^Valider la déclaration/ })).toHaveLength(1))
    expect(search).toHaveValue('Alice')

    await user.click(validateButton('Alice'))
    await vi.waitFor(() => expect(search).toHaveValue(''))
    await vi.waitFor(() => expect(validateButton('Bruno')).toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Déclarations' })).toHaveFocus()
  })

  it('heure refusée revalidée : la recherche reste, aucune heure d’un autre membre n’apparaît', async () => {
    queue = [pendingEntry(1, 'Alice', { status: 'rejected' }), pendingEntry(2, 'Bruno', { status: 'rejected' })]
    const user = await open()
    await user.click(screen.getByRole('button', { name: /^Statut/ }))
    await user.click(await screen.findByRole('option', { name: 'Refusée' }))
    await user.click(screen.getByRole('option', { name: 'En attente' }))
    await user.keyboard('{Escape}')
    const search = screen.getByRole('searchbox', { name: 'Rechercher un membre…' })
    await user.type(search, 'Bruno')
    await vi.waitFor(() => expect(screen.queryByText('Alice Martin')).toBeNull())
    await user.click(validateButton('Bruno'))

    expect(await screen.findByText('Aucune déclaration refusée pour cette recherche.')).toBeInTheDocument()
    expect(search).toHaveValue('Bruno')
    expect(screen.queryByText('Alice Martin')).toBeNull()
  })

  it('recherche sans résultat : elle reste, et le tableau le dit', async () => {
    const user = await open()
    const search = screen.getByRole('searchbox', { name: 'Rechercher un membre…' })
    await user.type(search, 'Zoé')
    expect(await screen.findByText('Aucune déclaration en attente pour cette recherche.')).toBeInTheDocument()
    expect(search).toHaveValue('Zoé')
  })

  it('dernière déclaration validée : la vue le dit, le focus reste sur son titre', async () => {
    queue = [pendingEntry(1, 'Alice')]
    const user = await open()
    await user.click(validateButton('Alice'))

    expect(await screen.findByText('Aucune heure à valider.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Déclarations' })).toHaveFocus()
  })

  it('validation groupée : le résultat dit combien sont validées, et pourquoi les autres ne le sont pas', async () => {
    apiPost.mockImplementation(async () => {
      queue = queue.filter(({ id }) => id !== 'h-3')
      return {
        data: {
          data: {
            validated: 1,
            failures: [
              {
                id: 'h-1',
                code: 'HOUR_ENTRY_OVERLAP',
                message: 'Cette déclaration chevauche une heure déjà comptée.',
                conflict: { startTime: queue[0].startTime, endTime: queue[0].endTime, eventName: 'Fête', source: 'booking', status: 'validated' },
              },
              { id: 'h-2', code: 'HOUR_ENTRY_CHANGED', message: 'Cette déclaration a été modifiée.', conflict: null },
            ],
          },
        },
      }
    })
    const user = await open()
    await user.click(screen.getByRole('checkbox', { name: 'Sélectionner les déclarations de la page' }))
    await user.click(screen.getByRole('button', { name: 'Valider la sélection' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("2 déclarations n'ont pas été validées")
    expect(within(alert).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Alice Martin, 2 janvier, 10:00–12:00 : chevauche une heure déjà comptée, le 2 janvier, 10:00–12:00 (Fête). Corrigez l\'une des deux, ou refusez celle qui est en trop.',
      'Bruno Martin, 3 janvier, 10:00–12:00 : Cette déclaration a été modifiée.',
    ])
    expect(toastSuccess).toHaveBeenCalledWith('1 déclaration validée.')
    expect(screen.queryByRole('toolbar')).toBeNull()

    await user.click(within(alert).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('« tout sélectionner » se limite à la page, et changer de page vide la sélection', async () => {
    queue = Array.from({ length: 12 }, (_, i) => pendingEntry(i + 1, `M${i + 1}`))
    const user = await open()
    await user.click(screen.getByRole('checkbox', { name: 'Sélectionner les déclarations de la page' }))
    expect(screen.getByRole('toolbar')).toHaveTextContent('10 déclarations sélectionnées')

    await user.click(screen.getByRole('button', { name: 'Page suivante' }))
    await vi.waitFor(() => expect(screen.queryByRole('toolbar')).toBeNull())
  })

  it('relecture : une ligne modifiée par le membre ou sortie de la page n’est plus sélectionnée', async () => {
    queue = Array.from({ length: 10 }, (_, i) => pendingEntry(i + 1, `M${i + 1}`))
    const user = await open()
    await user.click(screen.getByRole('checkbox', { name: 'Sélectionner les déclarations de la page' }))

    // M1 passe à 10 h ; une heure plus ancienne pousse M10 en page 2.
    queue = [pendingEntry(0, 'Ancien', { revision: 1 }), pendingEntry(1, 'M1', { revision: 2, durationMinutes: 600 }), ...queue.slice(1)]
    await queryClient.invalidateQueries()
    await vi.waitFor(() => expect(screen.getByRole('toolbar')).toHaveTextContent('8 déclarations sélectionnées'))
    await user.click(screen.getByRole('button', { name: 'Valider la sélection' }))

    await vi.waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith('/admin/hour-entries/validation', {
        entries: [2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ id: `h-${n}`, revision: n })),
      }),
    )
  })

  it('une validation relit le tableau, les détails des membres et l’espace membre', async () => {
    const user = await open()
    const keys = [['admin', 'hours', 'reference'], ['admin', 'users', 'u-Alice', 'hours'], ['me', 'hours', 'reference']]
    for (const key of keys) queryClient.setQueryData(key, {})
    await user.click(validateButton('Alice'))
    await vi.waitFor(() => {
      for (const key of keys) expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true)
    })
  })

  it('refus en cours d’envoi : Échap ne ferme pas le dialogue, l’échec s’y lit', async () => {
    let fail = (_error: Error) => {}
    apiPost.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject }))
    const user = await open()
    await user.click(rejectButton('Bruno'))
    await user.type(screen.getByRole('textbox', { name: 'Motif du refus' }), 'Doublon')
    await user.click(screen.getByRole('button', { name: 'Refuser' }))
    await user.keyboard('{Escape}')

    fail(new Error('500'))
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent("Le refus n'a pas été enregistré")
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Annuler' })).toBeEnabled())
    await user.keyboard('{Escape}')
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('échec de la requête : rien n’est annoncé validé, la file reste', async () => {
    apiPost.mockRejectedValue(Object.assign(new Error('500'), { response: { status: 500, data: {} } }))
    const user = await open()
    await user.click(validateButton('Alice'))

    expect(await screen.findByRole('alert')).toHaveTextContent('La validation a échoué')
    expect(toastSuccess).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(validateButton('Alice')).toBeEnabled())
  })

  it('refuser : dialogue nommant l’heure, motif envoyé ; Annuler rend le focus au bouton', async () => {
    apiPost.mockImplementation(async () => {
      queue = queue.filter(({ id }) => id !== 'h-2')
      return { data: { data: {} } }
    })
    const user = await open()
    await user.click(rejectButton('Bruno'))
    const dialog = await screen.findByRole('dialog', { name: 'Refuser cette déclaration ?' })
    expect(dialog).toHaveAccessibleDescription(/^La déclaration du 3 janvier, 10:00–12:00 \(2h, Formation\) n'entrera pas dans les heures de Bruno Martin\./)
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }))
    await vi.waitFor(() => expect(rejectButton('Bruno')).toHaveFocus())

    await user.click(rejectButton('Bruno'))
    await user.type(screen.getByRole('textbox', { name: 'Motif du refus' }), 'Doublon')
    await user.click(screen.getByRole('button', { name: 'Refuser' }))
    const title = screen.getByRole('heading', { name: 'Déclarations' })
    await vi.waitFor(() => expect(title).toHaveFocus())
    expect(title).toHaveAccessibleDescription('2 déclarations')
    expect(apiPost).toHaveBeenCalledWith('/admin/hour-entries/h-2/rejection', { revision: 2, reason: 'Doublon' })
    expect(toastSuccess).toHaveBeenCalledWith('Déclaration de Bruno Martin refusée.')
  })

  it('heure traitée par un autre administrateur pendant le refus : dialogue fermé, message dans la page', async () => {
    const message = 'Cette déclaration a été modifiée ou traitée entre-temps : elle est maintenant validée.'
    apiPost.mockImplementation(async () => {
      queue = queue.map((entry) => (entry.id === 'h-1' ? { ...entry, status: 'validated' } : entry))
      throw Object.assign(new Error('409'), { response: { status: 409, data: { error: { code: 'HOUR_ENTRY_CHANGED', message } } } })
    })
    const user = await open()
    await user.click(rejectButton('Alice'))
    await user.type(screen.getByRole('textbox', { name: 'Motif du refus' }), 'Doublon')
    await user.click(screen.getByRole('button', { name: 'Refuser' }))

    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('alert')).toHaveTextContent(`La déclaration d'Alice Martin n'a pas été refusée2 janvier, 10:00–12:00. ${message}`)
    expect(screen.queryByText('Alice Martin')).toBeNull()

    // Sortie du filtre « En attente » : le bouton l'ouvre, relue, et le filtre ne change pas.
    await user.click(screen.getByRole('button', { name: 'Voir la déclaration' }))
    const sheet = await screen.findByRole('dialog', { name: 'Modifier la déclaration' })
    expect(sheet).toHaveAccessibleDescription("Heures d'Alice Martin. Cette déclaration est validée.")
    expect(screen.queryByText(/n'a pas été refusée/)).toBeNull()
    await user.click(within(sheet).getByRole('button', { name: 'Annuler' }))
    await vi.waitFor(() => expect(screen.getByRole('heading', { name: 'Déclarations' })).toHaveFocus())
  })

  it.each(['refusée', 'validée'] as const)('heure déjà %s (réponse perdue, ou collègue plus rapide) : une information, pas un échec', async (status) => {
    const failure = { code: 'HOUR_ENTRY_ALREADY_REVIEWED', message: `Cette déclaration est déjà ${status}.` }
    const user = await open()
    if (status === 'refusée') {
      apiPost.mockRejectedValue(Object.assign(new Error('409'), { response: { status: 409, data: { error: failure } } }))
      await user.click(rejectButton('Alice'))
      await user.type(screen.getByRole('textbox', { name: 'Motif du refus' }), 'Doublon')
      await user.click(screen.getByRole('button', { name: 'Refuser' }))
    } else {
      apiPost.mockResolvedValue({ data: { data: { validated: 0, failures: [{ id: 'h-1', conflict: null, ...failure }] } } })
      await user.click(validateButton('Alice'))
    }

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(new RegExp(`^La déclaration d'Alice Martin est déjà ${status}2 janvier, 10:00–12:00\\.Voir la déclarationFermer$`))
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it('validation hors ligne : annoncée ; « Annuler » y renonce, sinon elle part au retour de la connexion', async () => {
    const text = 'Vous êtes hors ligne : la validation partira au retour de la connexion.'
    apiPost.mockResolvedValue({ data: { data: { validated: 1, failures: [] } } })
    const user = await open()
    try {
      onlineManager.setOnline(false)
      await user.click(validateButton('Alice'))
      const banner = (await screen.findByText(text)).closest<HTMLElement>('[role="status"]')!
      await user.click(within(banner).getByRole('button', { name: 'Annuler' }))
      expect(screen.queryByText(text)).toBeNull()
      onlineManager.setOnline(true)
      await queryClient.resumePausedMutations()
      expect(apiPost).not.toHaveBeenCalled()

      onlineManager.setOnline(false)
      await user.click(validateButton('Alice'))
      await screen.findByText(text)
    } finally {
      onlineManager.setOnline(true)
    }
    await vi.waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Déclaration d'Alice Martin validée."))
    expect(apiPost).toHaveBeenCalledTimes(1)
  })

  describe('refus hors ligne', () => {
    afterEach(() => onlineManager.setOnline(true))
    const rejectOffline = async () => {
      apiPost.mockResolvedValue({ data: { data: {} } })
      const user = await open()
      await user.click(rejectButton('Alice'))
      await user.type(screen.getByRole('textbox', { name: 'Motif du refus' }), 'Doublon')
      onlineManager.setOnline(false)
      await user.click(screen.getByRole('button', { name: 'Refuser' }))
      expect(await screen.findByText('Vous êtes hors ligne : le refus partira au retour de la connexion.')).toBeInTheDocument()
      expect(apiPost).not.toHaveBeenCalled()
      return user
    }

    it('annoncé, puis envoyé au retour de la connexion', async () => {
      await rejectOffline()
      onlineManager.setOnline(true)
      await vi.waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Déclaration d'Alice Martin refusée."))
      expect(apiPost).toHaveBeenCalledTimes(1)
    })

    it.each(['Annuler', 'Fermer'])('« %s » l’abandonne : rien ne part ensuite', async (button) => {
      const user = await rejectOffline()
      await user.click(screen.getByRole('button', { name: button }))
      await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      onlineManager.setOnline(true)
      await queryClient.resumePausedMutations()
      expect(queryClient.getMutationCache().getAll()).toHaveLength(0)
      expect(apiPost).not.toHaveBeenCalled()
    })
  })

  const openEntry = async (user: Awaited<ReturnType<typeof open>>, name: string) => {
    await user.click(screen.getByRole('button', { name: new RegExp(`ouvrir la déclaration (de |d')${name}`) }))
    const sheet = await screen.findByRole('dialog', { name: 'Modifier la déclaration' })
    return { sheet, button: (label: string) => within(sheet).getByRole('button', { name: label }) }
  }

  it('la date ouvre la déclaration, sans liste derrière ; Annuler rend le focus et garde recherche et sélection', async () => {
    const user = await open()
    await user.type(screen.getByRole('searchbox', { name: 'Rechercher un membre…' }), 'Martin')
    await user.click(screen.getByRole('checkbox', { name: /^Sélectionner la déclaration de Chloé/ }))
    const { sheet, button } = await openEntry(user, 'Bruno')
    expect(sheet).toHaveAccessibleDescription(/^Heures de Bruno Martin\./)
    expect(within(sheet).queryByRole('button', { name: 'Retour' })).toBeNull()
    for (const label of ['Supprimer', 'Refuser', 'Valider']) expect(button(label)).toBeInTheDocument()

    await user.click(button('Annuler'))
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: /ouvrir la déclaration de Bruno/ })).toHaveFocus()
    expect(screen.getByRole('searchbox', { name: 'Rechercher un membre…' })).toHaveValue('Martin')
    expect(screen.getByRole('toolbar')).toHaveTextContent('1 déclaration sélectionnée')
  })

  it('un clic sur la ligne ouvre la déclaration ; sur la case, non', async () => {
    const user = await open()
    await user.click(screen.getByRole('checkbox', { name: /^Sélectionner la déclaration de Bruno/ }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(screen.getByText('Montage'))
    expect(await screen.findByRole('dialog', { name: 'Modifier la déclaration' })).toHaveAccessibleDescription(/^Heures d'Alice Martin\./)
  })

  it('supprimer depuis la déclaration : confirmation, ligne retirée, focus sur le titre', async () => {
    apiDelete.mockImplementation(async () => {
      queue = queue.filter(({ id }) => id !== 'h-2')
      return { data: undefined }
    })
    const user = await open()
    const { button } = await openEntry(user, 'Bruno')
    await user.click(button('Supprimer'))
    const confirm = await screen.findByRole('alertdialog', { name: 'Supprimer cette déclaration ?' })
    await user.click(within(confirm).getByRole('button', { name: 'Supprimer' }))

    await vi.waitFor(() => expect(screen.queryByText('Bruno Martin')).toBeNull())
    expect(apiDelete).toHaveBeenCalledWith('/admin/hour-entries/h-2', { params: { revision: expect.any(Number) } })
    await vi.waitFor(() => expect(screen.getByRole('heading', { name: 'Déclarations' })).toHaveFocus())
  })

  it('modification arrivée trop tard : fenêtre fermée, message dans la page, qui mène à la déclaration', async () => {
    const message = 'Cette déclaration a été modifiée ou traitée entre-temps : elle est maintenant validée.'
    // Heure passée quel que soit le jour du test : le formulaire refuse une heure à venir.
    queue = [pendingEntry(2, 'Bruno', { startTime: '2025-01-03T09:00:00Z', endTime: '2025-01-03T11:00:00Z' })]
    apiPut.mockRejectedValue(Object.assign(new Error('409'), { response: { status: 409, data: { error: { code: 'HOUR_ENTRY_CHANGED', message } } } }))
    const user = await open()
    const { sheet, button } = await openEntry(user, 'Bruno')
    await user.type(within(sheet).getByRole('textbox', { name: 'Commentaire (facultatif)' }), 'x')
    await user.click(button('Valider'))

    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('alert')).toHaveTextContent(`La modification n'a pas été enregistréeBruno Martin, 3 janvier 2025, 10:00–12:00. ${message}`)
    expect(screen.getByRole('button', { name: 'Voir la déclaration' })).toBeInTheDocument()
  })

  it('le nom du membre ouvre ses heures', async () => {
    const user = await open()
    await user.click(screen.getByRole('button', { name: 'Heures de Chloé Martin' }))
    expect(onOpenMember).toHaveBeenCalledWith({ id: 'u-Chloé', name: 'Chloé Martin' })
  })
})
