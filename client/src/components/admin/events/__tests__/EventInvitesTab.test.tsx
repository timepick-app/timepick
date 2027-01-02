import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TooltipProvider } from '@/components/ui/tooltip'
import { EventInvitesTab } from '../EventInvitesTab'
import { useInvitationStatus } from '@/hooks/useInvitationStatus'
import { useInvitations } from '@/hooks/useInvitations'
import { useInvitationEligibility } from '@/hooks/useInvitationEligibility'
import { useRemoveEventUser, useSetEventUsers } from '@/hooks/useEvents'
import type { InvitationStatusUser } from '@/types/invitation'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

vi.mock('@/hooks/useInvitationStatus', () => ({ useInvitationStatus: vi.fn() }))
vi.mock('@/hooks/useInvitations', () => ({ useInvitations: vi.fn() }))
vi.mock('@/hooks/useInvitationEligibility', () => ({ useInvitationEligibility: vi.fn() }))
vi.mock('@/hooks/useEvents', () => ({ useRemoveEventUser: vi.fn(), useSetEventUsers: vi.fn() }))
vi.mock('@/components/admin/EventCancellationNotificationsSection', () => ({
  EventCancellationNotificationsSection: () => null,
}))

const user = (over: Partial<InvitationStatusUser>): InvitationStatusUser => ({
  id: 'u1',
  email: 'u@x.io',
  firstName: 'Jean',
  lastName: 'Dupont',
  phone: null,
  role: 'user',
  selectedAt: '2026-06-10T09:00:00Z',
  invitationStatus: 'pending',
  sentAt: null,
  clickedAt: null,
  firstSentAt: null,
  sendCount: 0,
  bookingCount: 0,
  ...over,
})

function setStatus(users: InvitationStatusUser[], isLoading = false) {
  vi.mocked(useInvitationStatus).mockReturnValue({
    users,
    isLoading,
    error: null,
    refetch: vi.fn(),
  })
}

const tab = () => (
  <TooltipProvider>
    <EventInvitesTab eventId="evt-1" isPublished />
  </TooltipProvider>
)
const renderTab = () => render(tab())

describe('EventInvitesTab', () => {
  beforeEach(() => {
    vi.mocked(useInvitations).mockReturnValue({
      invitations: [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
      sendInvitations: vi.fn(),
      isSending: false,
      resendInvitation: vi.fn(),
      isResending: false,
    })
    vi.mocked(useInvitationEligibility).mockReturnValue({ data: { canSend: true }, isLoading: false } as never)
    vi.mocked(useRemoveEventUser).mockReturnValue({ removeEventUser: vi.fn(), isRemoving: false })
    vi.mocked(useSetEventUsers).mockReturnValue({ setEventUsers: vi.fn(), isSetting: false })
  })

  it('liste non chargée : l’erreur s’affiche sans compteurs à zéro', () => {
    vi.mocked(useInvitationStatus).mockReturnValue({
      users: [],
      isLoading: false,
      error: "Les invités n'ont pas pu être chargés.",
      refetch: vi.fn(),
    })
    renderTab()

    expect(screen.getByRole('alert')).toHaveTextContent("Les invités n'ont pas pu être chargés.")
    expect(screen.queryByText(/0 invité/)).not.toBeInTheDocument()
  })

  it('affiche la ligne KPI et le tableau des invités', () => {
    setStatus([
      user({ id: 'a', firstName: 'Jean', lastName: 'Dupont', invitationStatus: 'pending' }),
      user({
        id: 'b',
        firstName: 'Marie',
        lastName: 'Martin',
        invitationStatus: 'sent',
        sentAt: '2026-06-12T09:00:00Z',
        firstSentAt: '2026-06-12T09:00:00Z',
        sendCount: 1,
      }),
    ])
    renderTab()

    // KPI : segments comptés depuis les lignes de statut.
    const heading = screen.getByText('Invités & invitations')
    expect(heading.parentElement).toHaveTextContent('2 invités')
    expect(heading.parentElement).toHaveTextContent('1 en attente')

    // Tableau : les deux invités sont listés.
    expect(screen.getByText('Jean Dupont')).toBeInTheDocument()
    expect(screen.getByText('Marie Martin')).toBeInTheDocument()

    // Toolbar : libellés courts visibles + aria-label complet (Drawbridge #51/#52).
    expect(
      screen.getByRole('button', { name: 'Envoyer une invitation aux 1 invités en attente' })
    ).toHaveTextContent('Envoyer (1)')
    expect(screen.getByRole('button', { name: 'Ajouter des invités' })).toHaveTextContent('Ajouter')
  })

  it('désactive « Envoyer » et relie le motif quand l\'événement n\'est pas éligible', () => {
    vi.mocked(useInvitationEligibility).mockReturnValue({
      data: {
        canSend: false,
        errorCode: 'NO_UPCOMING_SLOTS',
        errorMessage: 'Aucun créneau à venir : ajoutez un créneau futur pour envoyer des invitations',
      },
      isLoading: false,
    } as never)
    setStatus([user({ id: 'a', invitationStatus: 'pending' })])
    renderTab()

    const send = screen.getByRole('button', { name: 'Envoyer une invitation aux 1 invités en attente' })
    expect(send).toBeDisabled()
    const reason = screen.getByText(/Aucun créneau à venir/)
    expect(send).toHaveAttribute('aria-describedby', reason.id)
    // Le motif précède le bouton dans le DOM (R11).
    expect(reason.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('désactive « Envoyer » de la barre d\'actions groupées quand l\'envoi est impossible', async () => {
    vi.mocked(useInvitationEligibility).mockReturnValue({
      data: { canSend: false, errorCode: 'NO_UPCOMING_SLOTS', errorMessage: 'Aucun créneau à venir : ajoutez un créneau futur pour envoyer des invitations' },
      isLoading: false,
    } as never)
    setStatus([user({ id: 'a', firstName: 'Jean', lastName: 'Dupont', invitationStatus: 'pending' })])
    renderTab()

    await userEvent.setup().click(screen.getByRole('checkbox', { name: 'Sélectionner la ligne' }))
    const bulk = await screen.findByRole('toolbar', { name: 'Actions groupées' })
    const send = within(bulk).getByRole('button', { name: /^Envoyer \(1\)/ })
    expect(send).toBeDisabled()
    expect(within(bulk).getByRole('button', { name: /^Retirer \(1\)/ })).toBeEnabled()
  })

  describe('confirmation de l’envoi aux « En attente »', () => {
    const SKIP = 'Ne pas envoyer aux membres déjà inscrits'
    const waiting = (...bookingCounts: number[]) =>
      bookingCounts.map((bookingCount, i) => user({ id: `u${i}`, bookingCount }))

    async function openConfirm(users: InvitationStatusUser[]) {
      const sendInvitations = vi.fn()
      vi.mocked(useInvitations).mockReturnValue({
        ...vi.mocked(useInvitations)(''),
        sendInvitations,
      })
      setStatus(users)
      const { rerender } = renderTab()
      const actor = userEvent.setup()
      const opener = screen.getByRole('button', { name: /^Envoyer une invitation aux/ })
      await actor.click(opener)
      return { actor, opener, rerender, sendInvitations, dialog: await screen.findByRole('dialog') }
    }

    it('aucun inscrit : ni précision ni case ; seuls les « En attente » comptent', async () => {
      const { actor, dialog, sendInvitations } = await openConfirm([
        ...waiting(0, 0),
        user({ id: 'sent', invitationStatus: 'sent', bookingCount: 3 }),
      ])
      expect(dialog).toHaveTextContent("Vous êtes sur le point d'envoyer 2 invitations par e-mail.")
      expect(dialog).not.toHaveTextContent(/inscrit/)
      expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument()

      await actor.click(within(dialog).getByRole('button', { name: "Confirmer l'envoi" }))
      expect(sendInvitations).toHaveBeenCalledWith({ userIds: ['u0', 'u1'] })
    })

    it('case laissée décochée : tout le monde reçoit, inscrits compris', async () => {
      const { actor, dialog, sendInvitations } = await openConfirm(waiting(0, 1))
      expect(dialog).toHaveTextContent('2 membres en attente, dont 1 déjà inscrit à un créneau.')
      expect(within(dialog).getByRole('checkbox', { name: SKIP })).not.toBeChecked()

      await actor.click(within(dialog).getByRole('button', { name: "Confirmer l'envoi" }))
      expect(sendInvitations).toHaveBeenCalledWith({ userIds: ['u0', 'u1'] })
    })

    it('case cochée : nombre annoncé et liste envoyée sans les inscrits', async () => {
      const { actor, dialog, sendInvitations } = await openConfirm(waiting(0, 1, 2))
      expect(dialog).toHaveTextContent("Vous êtes sur le point d'envoyer 3 invitations par e-mail.")
      expect(dialog).toHaveTextContent('3 membres en attente, dont 2 déjà inscrits à un créneau.')

      await actor.click(within(dialog).getByRole('checkbox', { name: SKIP }))
      expect(dialog).toHaveTextContent("Vous êtes sur le point d'envoyer 1 invitation par e-mail.")
      await actor.click(within(dialog).getByRole('button', { name: "Confirmer l'envoi" }))
      expect(sendInvitations).toHaveBeenCalledWith({ userIds: ['u0'] })
    })

    it.each([
      [[2], '1 membre en attente, déjà inscrit à un créneau.'],
      [[1, 1], '2 membres en attente, tous déjà inscrits à un créneau.'],
    ])('tous inscrits (%j) : « %s »', async (bookingCounts, sentence) => {
      const { dialog } = await openConfirm(waiting(...bookingCounts))
      expect(dialog).toHaveTextContent(sentence)
    })

    it('tous inscrits et case cochée : envoi désactivé, raison affichée et reliée', async () => {
      const { actor, dialog } = await openConfirm(waiting(1))
      const confirm = within(dialog).getByRole('button', { name: "Confirmer l'envoi" })
      expect(confirm).toBeEnabled()

      await actor.click(within(dialog).getByRole('checkbox', { name: SKIP }))
      expect(confirm).toBeDisabled()
      expect(confirm).toHaveAccessibleDescription(
        'Aucune invitation à envoyer : tous les membres en attente sont déjà inscrits.'
      )
      expect(dialog).not.toHaveTextContent(/sur le point/)
    })

    it('fermer rend le focus à « Envoyer » ; la case revient décochée à la réouverture', async () => {
      const { actor, dialog, opener } = await openConfirm(waiting(0, 1))
      await actor.click(within(dialog).getByRole('checkbox', { name: SKIP }))
      await actor.keyboard('{Escape}')
      expect(opener).toHaveFocus()

      await actor.click(opener)
      expect(await screen.findByRole('checkbox', { name: SKIP })).not.toBeChecked()
    })

    it('liste vidée par une relecture, fenêtre ouverte : raison affichée, focus rendu à « Ajouter »', async () => {
      const { actor, dialog, rerender } = await openConfirm(waiting(0))
      setStatus([user({ id: 'u0', invitationStatus: 'sent' })])
      rerender(tab())
      expect(within(dialog).getByRole('button', { name: "Confirmer l'envoi" })).toBeDisabled()
      expect(dialog).toHaveTextContent("Aucune invitation à envoyer : plus aucun membre n'est en attente.")

      await actor.keyboard('{Escape}')
      expect(screen.getByRole('button', { name: 'Ajouter des invités' })).toHaveFocus()
    })

    it('après l’envoi, le focus reste dans la barre d’outils', async () => {
      const { actor, dialog } = await openConfirm(waiting(0))
      await actor.click(within(dialog).getByRole('button', { name: "Confirmer l'envoi" }))
      expect(screen.getByRole('button', { name: 'Ajouter des invités' })).toHaveFocus()
    })
  })

  it('la recherche ignore rôle, statut et nombre d’inscriptions', async () => {
    setStatus([user({ id: 'a', bookingCount: 12, sentAt: '2026-06-12T09:00:00Z', sendCount: 1 })])
    renderTab()
    const actor = userEvent.setup()
    const search = screen.getByPlaceholderText(/Rechercher par nom/)
    for (const term of ['12', 'user', 'pending']) {
      await actor.clear(search)
      await actor.type(search, term)
      expect(screen.queryByText('Jean Dupont')).not.toBeInTheDocument()
    }
    await actor.clear(search)
    await actor.type(search, 'dupont')
    expect(screen.getByText('Jean Dupont')).toBeInTheDocument()
  })

  it('affiche un état vide avec CTA quand aucun invité', () => {
    setStatus([])
    renderTab()
    expect(screen.getByText(/Aucun invité pour le moment/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Ajouter des invités/i })).toBeInTheDocument()
  })
})
