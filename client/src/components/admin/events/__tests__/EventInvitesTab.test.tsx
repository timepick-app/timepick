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

function renderTab() {
  return render(
    <TooltipProvider>
      <EventInvitesTab eventId="evt-1" isPublished />
    </TooltipProvider>
  )
}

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

  it('affiche un état vide avec CTA quand aucun invité', () => {
    setStatus([])
    renderTab()
    expect(screen.getByText(/Aucun invité pour le moment/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Ajouter des invités/i })).toBeInTheDocument()
  })
})
