import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { HourValidationPanel } from '../HourValidationPanel'

const { toastSuccess, toastError } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: toastError } }))
vi.mock('@/services/api', () => ({ default: { get: vi.fn(), put: vi.fn() } }))

import api from '@/services/api'

const apiGet = vi.mocked(api.get)
const apiPut = vi.mocked(api.put)
let setting: { enabled: boolean; pendingEntries: number }

async function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <HourValidationPanel />
    </QueryClientProvider>,
  )
  return { user: userEvent.setup(), toggle: await screen.findByRole('switch', { name: "Exiger l'accord d'un administrateur" }) }
}

beforeEach(() => {
  vi.clearAllMocks()
  setting = { enabled: true, pendingEntries: 1 }
  apiGet.mockImplementation(async () => ({ data: { data: setting } }))
  apiPut.mockImplementation(async (_url, body) => {
    const { enabled } = body as { enabled: boolean }
    setting = { enabled, pendingEntries: 0 }
    return { data: { data: { enabled, validated: enabled ? 0 : 4 } } }
  })
})

describe('HourValidationPanel', () => {
  it('hors ligne : échec immédiat, fenêtre refermée, rien ne part au retour du réseau', async () => {
    const { user, toggle } = await open()
    apiPut.mockRejectedValue(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }))
    try {
      onlineManager.setOnline(false)
      await user.click(toggle)
      await user.click(await screen.findByRole('button', { name: 'Désactiver la validation' }))
      await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
      await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      expect(apiPut).toHaveBeenCalledTimes(1)
    } finally {
      onlineManager.setOnline(true)
    }
    await vi.waitFor(() => expect(apiGet.mock.calls.length).toBeGreaterThan(1))
    expect(apiPut).toHaveBeenCalledTimes(1)
    expect(toggle).toBeChecked()
  })

  it('désactiver : confirmation avec le nombre relu, puis nombre réellement validé annoncé ; focus rendu', async () => {
    const { user, toggle } = await open()
    // Deux déclarations de plus depuis l'affichage de la page.
    setting = { enabled: true, pendingEntries: 3 }
    await user.click(toggle)

    const dialog = await screen.findByRole('alertdialog', { name: 'Désactiver la validation ?' })
    await vi.waitFor(() => expect(dialog).toHaveAccessibleDescription(/^3 déclarations en attente seront validées/))
    expect(apiPut).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Désactiver la validation' }))

    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(apiPut).toHaveBeenCalledWith('/admin/hours/validation', { enabled: false })
    expect(toastSuccess).toHaveBeenCalledWith('Validation désactivée : 4 déclarations validées.')
    expect(toggle).not.toBeChecked()
    expect(toggle).toHaveFocus()
  })

  it('relecture du nombre échouée : ni ancien nombre ni confirmation, « Réessayer » le relit', async () => {
    setting = { enabled: true, pendingEntries: 0 }
    const { user, toggle } = await open()
    apiGet.mockRejectedValueOnce(new Error('réseau'))
    await user.click(toggle)

    const dialog = await screen.findByRole('alertdialog')
    await vi.waitFor(() => expect(dialog).toHaveAccessibleDescription(/n'a pas pu être vérifié/))
    expect(screen.queryByRole('button', { name: 'Désactiver la validation' })).toBeNull()

    setting = { enabled: true, pendingEntries: 7 }
    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    await vi.waitFor(() => expect(dialog).toHaveAccessibleDescription(/^7 déclarations/))
    expect(screen.getByRole('button', { name: 'Désactiver la validation' })).toBeEnabled()
  })

  it('annuler ne change rien', async () => {
    const { user, toggle } = await open()
    await user.click(toggle)
    await user.click(await screen.findByRole('button', { name: 'Annuler' }))
    expect(apiPut).not.toHaveBeenCalled()
    expect(toggle).toBeChecked()
  })

  it('activer : sans confirmation ; un échec laisse le réglage en place et le dit', async () => {
    setting = { enabled: false, pendingEntries: 0 }
    apiPut.mockRejectedValueOnce(Object.assign(new Error('500'), { response: { status: 500, data: {} } }))
    const { user, toggle } = await open()
    await user.click(toggle)
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith("Le réglage n'a pas été enregistré. Il est inchangé, réessayez."))
    expect(toggle).not.toBeChecked()

    await vi.waitFor(() => expect(toggle).toBeEnabled())
    await user.click(toggle)
    await vi.waitFor(() => expect(toggle).toBeChecked())
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
