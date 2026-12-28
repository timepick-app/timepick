import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { EncryptionKeyPanel } from '../EncryptionKeyPanel'
import type { AdminEncryptionKeyStatus } from '@/services/encryption-key.service'

const mockGetAdminEncryptionKey = vi.fn()
const mockRevealEncryptionKey = vi.fn()
vi.mock('@/services/encryption-key.service', () => ({
  getAdminEncryptionKey: () => mockGetAdminEncryptionKey(),
  revealEncryptionKey: () => mockRevealEncryptionKey(),
}))

const createQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } })

const renderPanel = () =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <EncryptionKeyPanel />
    </QueryClientProvider>
  )

const fileStatus: AdminEncryptionKeyStatus = { source: 'file' }
const envStatus: AdminEncryptionKeyStatus = { source: 'env' }
const rawKey = 'a1b2'.repeat(16) // 64 hex chars

describe('EncryptionKeyPanel — source=file', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetAdminEncryptionKey.mockResolvedValue(fileStatus)
    mockRevealEncryptionKey.mockResolvedValue({ key: rawKey })
  })

  it('cliquer "Révéler la clé" affiche la clé brute renvoyée par revealEncryptionKey', async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(await screen.findByRole('button', { name: /révéler la clé/i }))

    await waitFor(() => {
      expect(mockRevealEncryptionKey).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(screen.getByTestId('encryption-key-revealed')).toHaveValue(rawKey)
    })
    expect(screen.getByRole('button', { name: /masquer la clé/i })).toHaveAttribute('aria-expanded', 'true')
  })

  it('le bouton Copier copie la clé brute (état) via navigator.clipboard.writeText', async () => {
    const user = userEvent.setup()
    const writeTextSpy = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextSpy },
      configurable: true,
    })
    renderPanel()
    await user.click(await screen.findByRole('button', { name: /révéler la clé/i }))
    await waitFor(() => expect(screen.getByTestId('encryption-key-revealed')).toHaveValue(rawKey))

    await user.click(screen.getByRole('button', { name: /^copier$/i }))

    await waitFor(() => {
      expect(writeTextSpy).toHaveBeenCalledWith(rawKey)
    })
  })
})

describe('EncryptionKeyPanel — source=env', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetAdminEncryptionKey.mockResolvedValue(envStatus)
  })

  it("clé réglée sur le serveur : aucune carte, même après la réponse", async () => {
    const { container } = renderPanel()
    await waitFor(() => expect(mockGetAdminEncryptionKey.mock.settledResults[0]?.type).toBe('fulfilled'))
    expect(container).toBeEmptyDOMElement()
  })
})
