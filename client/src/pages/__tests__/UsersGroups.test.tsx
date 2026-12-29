import type { ReactNode } from 'react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { setOrgTimezone } from '@/lib/orgTime'
import Users from '../Users'

setOrgTimezone('Europe/Paris')

// Page réelle, vrais hooks : seules la session, la mise en page et la couche HTTP sont simulées.
vi.mock('@/services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me', role: 'admin' }, logout: vi.fn() }) }))
vi.mock('@/hooks/useAdminAuth', () => ({ useAdminAuth: () => ({ isAuthChecked: true }) }))
vi.mock('@/components/layout/AdminLayout', () => ({
  AdminLayout: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}))

import api from '@/services/api'

// Radix Select s'appuie sur ces méthodes, absentes de jsdom.
beforeAll(() => {
  for (const name of ['releasePointerCapture', 'hasPointerCapture', 'scrollIntoView']) {
    if (!(name in HTMLElement.prototype)) {
      Object.defineProperty(HTMLElement.prototype, name, { value: vi.fn(), configurable: true })
    }
  }
})

const INFO = { id: 'g-info', name: 'Informatique', memberCount: 1 }
const COM = { id: 'g-com', name: 'Communication', memberCount: 1 }
const ALICE = {
  id: 'alice',
  email: 'alice@example.com',
  firstName: 'Alice',
  lastName: null,
  role: 'user',
  createdAt: '2026-01-01T00:00:00Z',
  groups: [{ id: COM.id, name: COM.name }, { id: INFO.id, name: INFO.name }],
}

let groups: (typeof INFO)[]

const listCalls = () =>
  vi.mocked(api.get).mock.calls.map(([url]) => url).filter((url) => url.startsWith('/admin/users?'))
const lastQuery = () => new URLSearchParams(listCalls().at(-1)?.split('?')[1])

async function open(): Promise<UserEvent> {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 300_000 }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter><Users /></MemoryRouter>
    </QueryClientProvider>,
  )
  await screen.findAllByText('alice@example.com')
  await screen.findByRole('combobox', { name: 'Filtrer par groupe' })
  return userEvent.setup()
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  groups = [COM, INFO]
  vi.mocked(api.get).mockImplementation(async (url: string) =>
    url === '/admin/member-groups'
      ? { data: { data: { groups, visibleToMembers: false } } }
      : url === '/admin/users/alice'
        ? { data: { ...ALICE, groups: ALICE.groups.filter(({ id }) => groups.some((group) => group.id === id)), bookings: [] } }
        : { data: { users: [ALICE], pagination: { page: 1, limit: 20, total: 60, totalPages: 3 } } },
  )
})

describe('Page Membres : groupes', () => {
  it('filtrer par groupe interroge le serveur depuis la page 1 ; supprimer ce groupe lève le filtre', async () => {
    const user = await open()
    await user.click(screen.getByRole('button', { name: 'Page suivante' }))
    await waitFor(() => expect(lastQuery().get('page')).toBe('2'))

    await user.click(screen.getByRole('combobox', { name: 'Filtrer par groupe' }))
    await user.click(await screen.findByRole('option', { name: 'Informatique' }))
    await waitFor(() => expect(lastQuery().get('groupId')).toBe('g-info'))
    expect(lastQuery().get('page')).toBe('1')

    vi.mocked(api.delete).mockImplementation(async () => {
      groups = [COM]
      return { data: undefined }
    })
    await user.click(screen.getByRole('button', { name: 'Groupes' }))
    await user.click(await screen.findByRole('button', { name: 'Supprimer le groupe Informatique' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }))
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Filtrer par groupe' })).toHaveTextContent('Tous les groupes'),
    )
  })

  it('un groupe supprimé ailleurs refuse un enregistrement, puis disparaît de la fiche', async () => {
    const user = await open()
    vi.mocked(api.put).mockImplementationOnce(async () => {
      groups = [COM]
      throw { response: { status: 404, data: { error: "Ce groupe n'existe plus.", code: 'MEMBER_GROUP_NOT_FOUND' } } }
    })
    vi.mocked(api.put).mockResolvedValue({ data: ALICE })
    await user.click(screen.getAllByText('alice@example.com')[0])
    await user.click(await screen.findByRole('button', { name: 'Modifier' }))
    expect(await screen.findByRole('checkbox', { name: 'Informatique' })).toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: 'Communication' }))
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Informatique' })).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
    expect(vi.mocked(api.put).mock.calls[1][1]).toMatchObject({ group_ids: [] })
  })

  it('après un enregistrement, la fiche est relue : un groupe ajouté ailleurs y apparaît', async () => {
    groups = [COM]
    const user = await open()
    vi.mocked(api.put).mockResolvedValue({ data: ALICE })
    await user.click(screen.getAllByText('alice@example.com')[0])
    await user.click(await screen.findByRole('button', { name: 'Modifier' }))
    groups = [COM, INFO]
    await user.type(await screen.findByLabelText('Nom'), 'Martin')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Modifications enregistrées.')).toBeInTheDocument()
    expect(await within(screen.getByRole('dialog')).findByText('Communication, Informatique')).toBeInTheDocument()
  })
})
