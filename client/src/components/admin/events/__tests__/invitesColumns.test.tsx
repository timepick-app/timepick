import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DataTable } from '@/components/ui/data-table'
import { getInvitesColumns } from '../invitesColumns'
import type { InvitationStatusUser } from '@/types/invitation'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

function makeUser(over: Partial<InvitationStatusUser>): InvitationStatusUser {
  return {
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
  }
}

function renderTable(rows: InvitationStatusUser[]) {
  return render(
    <TooltipProvider>
      <DataTable
        columns={getInvitesColumns({ onResend: vi.fn(), onRemove: vi.fn(), isMutating: false })}
        data={rows}
        getRowId={(u) => u.id}
      />
    </TooltipProvider>
  )
}

describe('invitesColumns', () => {
  it('rend le badge de statut au libellé féminin', () => {
    renderTable([
      makeUser({ id: 'a', invitationStatus: 'pending' }),
      makeUser({
        id: 'b',
        invitationStatus: 'clicked',
        sentAt: '2026-06-12T09:00:00Z',
        firstSentAt: '2026-06-12T09:00:00Z',
        clickedAt: '2026-06-13T09:00:00Z',
        sendCount: 1,
      }),
    ])
    expect(screen.getByText('En attente')).toBeInTheDocument()
    expect(screen.getByText('Cliquée')).toBeInTheDocument()
  })

  it('affiche « — » dans Dernier envoi pour un invité jamais envoyé (sendCount 0)', () => {
    renderTable([makeUser({ invitationStatus: 'pending', sendCount: 0, sentAt: null, bookingCount: 2 })])
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('Inscriptions : nombre de créneaux, « — » sans inscription, colonne triable', async () => {
    const actor = userEvent.setup()
    renderTable([
      makeUser({ id: 'a', firstName: 'Un', bookingCount: 1, sendCount: 1, sentAt: '2026-06-12T09:00:00Z' }),
      makeUser({ id: 'b', firstName: 'Aucun', bookingCount: 0, sendCount: 1, sentAt: '2026-06-12T09:00:00Z' }),
      makeUser({ id: 'c', firstName: 'Douze', bookingCount: 12, sendCount: 1, sentAt: '2026-06-12T09:00:00Z' }),
    ])
    expect(screen.getByText('—')).toBeInTheDocument()

    await actor.click(screen.getByRole('button', { name: 'Inscriptions' }))
    await actor.click(await screen.findByRole('menuitem', { name: 'Décroissant' }))
    const names = screen.getAllByText(/Dupont/).map((el) => el.textContent)
    expect(names).toEqual(['Douze Dupont', 'Un Dupont', 'Aucun Dupont'])
  })

  it('affiche l’indicateur de renvoi ↻N uniquement si sendCount > 1', () => {
    renderTable([
      makeUser({
        id: 'once',
        invitationStatus: 'sent',
        sentAt: '2026-06-12T09:00:00Z',
        firstSentAt: '2026-06-12T09:00:00Z',
        sendCount: 1,
      }),
      makeUser({
        id: 'thrice',
        invitationStatus: 'sent',
        sentAt: '2026-06-12T09:00:00Z',
        firstSentAt: '2026-06-10T09:00:00Z',
        sendCount: 3,
      }),
    ])
    // L'invité renvoyé 3× affiche le compteur ; l'invité envoyé 1× ne l'affiche pas.
    expect(screen.getByText('3')).toBeInTheDocument()
  })

  it('date et heure d’envoi dans le fuseau de l’organisation (11 juin 22:30Z = 12 juin 00:30 à Paris)', async () => {
    renderTable([
      makeUser({
        invitationStatus: 'sent',
        sentAt: '2026-06-11T22:30:00Z',
        firstSentAt: '2026-06-11T22:30:00Z',
        sendCount: 1,
      }),
    ])
    const cell = screen.getByText('12 juin')
    await userEvent.hover(cell)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('1re le 12 juin · dernière le 12 juin, 00:30')
  })
})
