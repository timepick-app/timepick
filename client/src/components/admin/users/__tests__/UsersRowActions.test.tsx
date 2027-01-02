import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AxiosError, AxiosHeaders } from 'axios'
import api from '@/services/api'
import type { User } from '@/types/user'
import { UsersRowActions } from '../UsersRowActions'

// AD-9 : « Déconnecter partout » — confirmation, appel, toasts. Hook réel, API simulée.
const { toastSuccess, toastError } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: toastError } }))

const ALICE: User = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'alice@example.com',
  firstName: 'Alice',
  lastName: 'Martin',
  role: 'user',
  createdAt: '2026-06-12T10:00:00Z',
  bookingCount: 0,
}

const onOpenHours = vi.fn()

function renderActions(isCurrentUser = false) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <UsersRowActions user={ALICE} isCurrentUser={isCurrentUser} onEdit={vi.fn()} onOpen={vi.fn()} onOpenHours={onOpenHours} onDelete={vi.fn()} />
    </QueryClientProvider>,
  )
}

async function openConfirmation() {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Actions du membre' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Déconnecter partout' }))
  await screen.findByRole('alertdialog', { name: 'Déconnecter Alice Martin partout ?' })
  return user
}

describe('UsersRowActions — heures', () => {
  it('« Voir ses heures » ouvre le panneau du membre, le focus rendu au bouton du menu', async () => {
    renderActions()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Actions du membre' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Voir ses heures' }))

    await waitFor(() => expect(onOpenHours).toHaveBeenCalledWith(ALICE))
    expect(screen.getByRole('button', { name: 'Actions du membre' })).toHaveFocus()
  })
})

describe('UsersRowActions — Déconnecter partout', () => {
  beforeEach(() => {
    vi.mocked(api.post).mockReset()
    toastSuccess.mockReset()
    toastError.mockReset()
  })

  it('confirmation puis appel de revoke-sessions, toast de succès, dialogue fermé', async () => {
    vi.mocked(api.post).mockResolvedValue({ status: 204, data: '' })
    renderActions()
    const user = await openConfirmation()

    expect(api.post).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Déconnecter partout' }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/admin/users/${ALICE.id}/revoke-sessions`))
    expect(toastSuccess).toHaveBeenCalledWith("Sessions d'Alice Martin fermées sur tous ses appareils.")
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('« Annuler » ferme sans appel et rend le focus au bouton du menu', async () => {
    renderActions()
    const user = await openConfirmation()
    await user.click(screen.getByRole('button', { name: 'Annuler' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(api.post).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Actions du membre' })).toHaveFocus()
  })

  it('échec serveur ⇒ toast d’échec qui dit que les sessions restent ouvertes, dialogue gardé', async () => {
    vi.mocked(api.post).mockRejectedValue(
      new AxiosError('500', 'ERR_BAD_RESPONSE', undefined, undefined, {
        status: 500, statusText: 'Error', headers: {}, config: { headers: new AxiosHeaders() }, data: { error: 'Server Error' },
      }),
    )
    renderActions()
    const user = await openConfirmation()
    await user.click(screen.getByRole('button', { name: 'Déconnecter partout' }))

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("La déconnexion n'a pas abouti : les sessions d'Alice Martin restent ouvertes. Réessayez."),
    )
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('sur la ligne de l’administrateur connecté, l’action n’est pas proposée', async () => {
    renderActions(true)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Actions du membre' }))
    expect(await screen.findByRole('menuitem', { name: 'Ouvrir la fiche' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Déconnecter partout' })).not.toBeInTheDocument()
  })
})
