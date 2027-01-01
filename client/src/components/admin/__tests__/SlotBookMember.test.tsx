import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AdminRosterEntry } from '@timepick/shared'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setOrgTimezone } from '@/lib/orgTime'
import { SlotRoster } from '../SlotRoster'

setOrgTimezone('Europe/Paris')

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn(), put: vi.fn() }))
vi.mock('@/services/api', () => ({ default: api, api }))

const member = (id: string, firstName: string, lastName: string) => ({
  id,
  firstName,
  lastName,
  email: `${firstName.toLowerCase()}@exemple.org`,
  role: 'user',
  groups: [],
})
const ALICE = member('u-alice', 'Alice', 'Martin')
const BRUNO = member('u-bruno', 'Bruno', 'Petit')
const CHLOE = member('u-chloe', 'Chloé', 'Roux')

const entry = (user: typeof ALICE, overrides: Partial<AdminRosterEntry> = {}): AdminRosterEntry => ({
  bookingId: `b-${user.id}`,
  userId: user.id,
  name: `${user.firstName} ${user.lastName}`,
  isAbsent: false,
  isAccountable: false,
  attendanceChangedAt: null,
  attendanceChangedBy: null,
  adminBookedAt: null,
  adminBookedBy: null,
  ...overrides,
})

const refusal = (code: string, message: string) => ({ response: { status: 409, data: { error: { code, message } } } })
/** Refus pendant lequel le bouton désactivé perd le focus, comme dans un vrai navigateur (jsdom le garde). */
const refuseBooking = (code: string, message: string) =>
  api.post.mockImplementation(async () => {
    ;(document.activeElement as HTMLElement).blur()
    throw refusal(code, message)
  })

function renderBlock(
  roster: AdminRosterEntry[] = [],
  { capacity = 3, blockedReason = null as string | null, ended = false } = {},
) {
  const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault())
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const block = (places: number, entries = roster) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <form onSubmit={onSubmit}>
          <SlotRoster
            roster={entries}
            currentBookings={entries.length}
            capacity={places}
            management={{
              eventId: 'e1',
              slot: {
                id: 's1',
                startTime: '2027-01-06T09:00:00Z',
                endTime: '2027-01-06T11:00:00Z',
                description: 'Buvette',
              },
              blockedReason,
              ended,
            }}
            onSetAttendance={vi.fn()}
          />
          <button type="submit">Enregistrer</button>
        </form>
      </TooltipProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(block(capacity))
  return {
    onSubmit,
    setCapacity: (places: number) => rerender(block(places)),
    setRoster: (entries: AdminRosterEntry[]) => rerender(block(capacity, entries)),
  }
}

const picker = () => screen.getByRole('combobox', { name: 'Inscrire un membre' })
const notify = () => screen.getByRole('checkbox', { name: 'Prévenir le membre par e-mail' })

async function choose(name: RegExp) {
  await waitFor(() => expect(picker()).toBeEnabled())
  await userEvent.click(picker())
  await userEvent.click(await screen.findByRole('option', { name }))
}

describe('Inscrire et retirer un membre depuis un créneau', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.get.mockImplementation(async (url: string) =>
      url.includes('/invitations/status')
        ? { data: { data: [ALICE, BRUNO] } }
        : { data: { users: [CHLOE, ALICE, BRUNO], pagination: null } },
    )
    api.post.mockResolvedValue({ data: {} })
    api.delete.mockResolvedValue({ data: {} })
  })

  it("propose les invités d'abord, les non-invités à part, jamais les inscrits ; trouve par e-mail", async () => {
    renderBlock([entry(ALICE)])
    await waitFor(() => expect(picker()).toBeEnabled())
    await userEvent.click(picker())

    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual([expect.stringContaining('Bruno Petit'), expect.stringContaining('Chloé Roux')])
    expect(screen.getByText('Autres membres (non invités)')).toBeInTheDocument()

    await userEvent.type(screen.getByPlaceholderText(/Rechercher par nom ou e-mail/), 'bruno@')
    expect(screen.getAllByRole('option')).toHaveLength(1)
  })

  it('inscrit au clavier sans enregistrer le créneau, puis vide le choix', async () => {
    const { onSubmit } = renderBlock()
    await waitFor(() => expect(picker()).toBeEnabled())
    picker().focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.type(await screen.findByPlaceholderText(/Rechercher par nom/), 'alice{Enter}')
    expect(picker()).toHaveTextContent('Alice Martin')
    expect(api.post).not.toHaveBeenCalled()

    screen.getByRole('button', { name: 'Inscrire' }).focus()
    await userEvent.keyboard('{Enter}')

    expect(api.post).toHaveBeenCalledExactlyOnceWith('/admin/slots/s1/bookings', { userId: 'u-alice', notify: true })
    expect(onSubmit).not.toHaveBeenCalled()
    await waitFor(() => expect(picker()).toHaveTextContent('Choisir un membre'))
    expect(screen.getByRole('heading', { name: 'Inscrits' })).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent('Inscription enregistrée pour Alice Martin.')

    // Le résultat s'efface au choix suivant : il ne doit pas se lire comme celui de la nouvelle personne.
    await choose(/Bruno Petit/)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it("annonce l'ajout aux invités avant l'inscription d'un non-invité", async () => {
    renderBlock()
    await choose(/Chloé Roux/)
    expect(screen.getByRole('button', { name: 'Inscrire' })).toHaveAccessibleDescription(/n'est pas invité/)
    await userEvent.click(notify())
    await userEvent.click(screen.getByRole('button', { name: 'Inscrire' }))
    expect(api.post).toHaveBeenCalledWith('/admin/slots/s1/bookings', { userId: 'u-chloe', notify: false })
  })

  it('créneau terminé : prévient par défaut, ne propose pas de retirer', async () => {
    renderBlock([entry(BRUNO, { isAccountable: true })], { ended: true })
    expect(await screen.findByRole('checkbox')).toBeChecked()
    expect(screen.queryByRole('button', { name: /^Retirer/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Marquer absent : Bruno Petit' })).toBeInTheDocument()
  })

  it('créneau terminé : annonce que les heures compteront, invité ou non', async () => {
    renderBlock([], { ended: true })
    const button = await screen.findByRole('button', { name: 'Inscrire' })
    const warning = /ses heures seront comptées.*seulement marquer une absence/
    expect(button).toHaveAccessibleDescription(warning)
    await choose(/Alice Martin/)
    expect(button).toHaveAccessibleDescription(warning)
    await choose(/Chloé Roux/)
    expect(button).toHaveAccessibleDescription(/n'est pas invité.*ses heures seront comptées/)
  })

  it('créneau complet : choix et bouton désactivés, raison rattachée', async () => {
    renderBlock([entry(ALICE)], { capacity: 1 })
    const button = await screen.findByRole('button', { name: 'Inscrire' })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(/Créneau complet/)
    expect(picker()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Retirer : Alice Martin' })).toBeEnabled()
  })

  it('créneau annulé ou brouillon : la raison, ni inscription ni retrait', () => {
    renderBlock([entry(ALICE)], { blockedReason: 'Événement en brouillon' })
    expect(screen.getByText('Événement en brouillon')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Retirer/ })).not.toBeInTheDocument()
  })

  it('refus du serveur : son message dans le bloc, le choix est conservé', async () => {
    refuseBooking('HOUR_ENTRY_OVERLAP', 'Ce membre a déjà des heures déclarées au même moment.')
    renderBlock()
    await choose(/Alice Martin/)
    await userEvent.click(screen.getByRole('button', { name: 'Inscrire' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('déjà des heures déclarées')
    expect(picker()).toHaveTextContent('Alice Martin')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Inscrire' })).toHaveFocus())
  })

  it('refus « complet » : le bouton se désactive, le focus revient au titre du bloc', async () => {
    refuseBooking('SLOT_FULL', 'Ce créneau est complet.')
    const { setCapacity } = renderBlock([entry(BRUNO)], { capacity: 2 })
    await choose(/Alice Martin/)
    await userEvent.click(screen.getByRole('button', { name: 'Inscrire' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('complet')
    setCapacity(1)
    expect(screen.getByRole('button', { name: 'Inscrire' })).toBeDisabled()
    expect(screen.getByRole('heading', { name: 'Inscrits' })).toHaveFocus()
  })

  it('un retrait efface le refus précédent et garde le choix', async () => {
    refuseBooking('SLOT_FULL', 'Ce créneau est désormais complet.')
    renderBlock([entry(BRUNO)])
    await choose(/Alice Martin/)
    await userEvent.click(screen.getByRole('button', { name: 'Inscrire' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('complet')
    await userEvent.click(screen.getByRole('button', { name: 'Retirer : Bruno Petit' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Retirer' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Inscription retirée pour Bruno Petit.')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(picker()).toHaveTextContent('Alice Martin')
  })

  const lost = Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })

  it("inscription sans réponse : non confirmée, puis confirmée si la liste relue montre le membre", async () => {
    api.post.mockRejectedValue(lost)
    const { setRoster } = renderBlock([entry(BRUNO)])
    await choose(/Alice Martin/)
    await userEvent.click(screen.getByRole('button', { name: 'Inscrire' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("l'inscription n'est pas confirmée")
    expect(picker()).toHaveTextContent('Alice Martin')

    setRoster([entry(BRUNO), entry(ALICE)])
    expect(screen.getByRole('status')).toHaveTextContent('Inscription enregistrée pour Alice Martin.')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    // Retirée ensuite, elle ne réapparaît pas déjà choisie.
    setRoster([entry(BRUNO)])
    expect(picker()).toHaveTextContent('Choisir un membre')
  })

  it("retrait sans réponse : non confirmé, puis confirmé si l'inscription a disparu", async () => {
    api.delete.mockRejectedValue(lost)
    const { setRoster } = renderBlock([entry(ALICE)])
    await userEvent.click(screen.getByRole('button', { name: 'Retirer : Alice Martin' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Retirer' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("le retrait n'est pas confirmé")

    setRoster([])
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByRole('status')).toHaveTextContent('Inscription retirée pour Alice Martin.')
  })

  it('liste non chargée : le dit et permet de réessayer', async () => {
    api.get.mockRejectedValue(refusal('INTERNAL_ERROR', 'boom'))
    renderBlock()
    expect(await screen.findByRole('alert')).toHaveTextContent("La liste des membres n'a pas pu être chargée")
    api.get.mockImplementation(async (url: string) =>
      url.includes('/invitations/status') ? { data: { data: [] } } : { data: { users: [ALICE], pagination: null } },
    )
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(picker()).toBeEnabled())
  })

  it("dit quand l'inscription vient d'un administrateur, et seulement alors", () => {
    renderBlock([
      entry(ALICE, { adminBookedAt: '2026-12-29T10:00:00Z', adminBookedBy: { id: 'a', name: 'Paul Recette' } }),
      entry(BRUNO, { adminBookedAt: '2026-12-29T10:00:00Z' }),
      entry(CHLOE),
    ])
    const [alice, bruno, chloe] = screen.getAllByRole('listitem')
    expect(alice).toHaveTextContent('Inscription par Paul Recette')
    expect(bruno).toHaveTextContent('Inscription par un compte supprimé')
    expect(chloe).not.toHaveTextContent('Inscription par')
  })

  it('retire après une confirmation qui nomme la personne et le créneau, et rend le focus au bloc', async () => {
    renderBlock([entry(ALICE)])
    await userEvent.click(screen.getByRole('button', { name: 'Retirer : Alice Martin' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Retirer Alice Martin de ce créneau ?' })
    expect(dialog).toHaveAccessibleDescription(/mer\. 6 janvier, 10:00 → 12:00 · Buvette/i)
    expect(within(dialog).getByRole('checkbox')).toBeChecked()
    await userEvent.click(within(dialog).getByRole('checkbox'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Retirer' }))

    expect(api.delete).toHaveBeenCalledWith('/admin/bookings/b-u-alice', { params: { notify: false } })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Inscrits' })).toHaveFocus())
    expect(screen.getByRole('status')).toHaveTextContent('Inscription retirée pour Alice Martin.')
  })

  it('retrait refusé : la fenêtre reste ouverte avec la raison', async () => {
    api.delete.mockRejectedValue(refusal('SLOT_PAST', 'Ce créneau est terminé.'))
    renderBlock([entry(ALICE)])
    await userEvent.click(screen.getByRole('button', { name: 'Retirer : Alice Martin' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Retirer' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Ce créneau est terminé.')
  })
})
