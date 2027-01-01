import { useState } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OrganizationLogoField } from '../OrganizationLogoField'

const { post, del, toastSuccess, toastError } = vi.hoisted(() => ({
  post: vi.fn(),
  del: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))
vi.mock('@/services/api', () => ({ default: { post, delete: del } }))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: toastError } }))

const file = new File(['image'], 'logo.png', { type: 'image/png' })

function Harness({ initial, variant }: { initial: string; variant: 'admin' | 'setup' }) {
  const [logo, setLogo] = useState(initial)
  const [step, setStep] = useState(0)
  return (
    <>
      <input aria-label="Nom" />
      <button onClick={() => setStep(step + 1)}>changer d’étape</button>
      <OrganizationLogoField key={step} logo={logo} variant={variant} onChange={setLogo} />
    </>
  )
}

const renderField = (initial: string, variant: 'admin' | 'setup' = 'admin') =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Harness initial={initial} variant={variant} />
    </QueryClientProvider>,
  )

describe('OrganizationLogoField', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    post.mockResolvedValue({ data: { data: { logo: 'https://cdn.example/nouveau.webp' } } })
    del.mockResolvedValue({})
  })

  it.each([
    ['admin', '/admin/settings/organization/logo'],
    ['setup', '/setup/organization/logo'],
  ] as const)('%s : envoie puis supprime le logo, le focus revient sur la zone', async (variant, url) => {
    renderField('', variant)
    expect(screen.queryByTestId('organization-logo-remove-button')).not.toBeInTheDocument()

    await userEvent.upload(screen.getByTestId('organization-logo-input'), file)
    await waitFor(() =>
      expect(screen.getByTestId('organization-logo-preview')).toHaveAttribute('src', 'https://cdn.example/nouveau.webp'),
    )
    expect(post.mock.calls[0][0]).toBe(url)
    expect((post.mock.calls[0][1] as FormData).get('logo')).toBe(file)

    await userEvent.click(screen.getByTestId('organization-logo-remove-button'))
    await waitFor(() => expect(screen.queryByTestId('organization-logo-preview')).not.toBeInTheDocument())
    expect(del).toHaveBeenCalledWith(url)
    expect(toastSuccess.mock.calls).toEqual([['Logo mis à jour'], ['Logo supprimé']])
    await waitFor(() => expect(screen.getByTestId('organization-logo-input')).toHaveFocus())
  })

  it('envoi ou suppression en échec : le logo reste, le motif est affiché, un nouvel essai est possible', async () => {
    post.mockRejectedValue(new Error('réseau'))
    del.mockRejectedValue(new Error('réseau'))
    renderField('https://cdn.example/actuel.webp')

    await userEvent.upload(screen.getByTestId('organization-logo-input'), file)
    await waitFor(() => expect(toastError).toHaveBeenLastCalledWith(expect.stringContaining("L'envoi du logo a échoué")))
    // Le bouton, toujours là, a encore le focus : il peut disparaître à la relecture des réglages.
    await userEvent.click(screen.getByTestId('organization-logo-remove-button'))
    await waitFor(() => expect(screen.getByTestId('organization-logo-input')).toHaveFocus())
    await waitFor(() => expect(toastError).toHaveBeenLastCalledWith(expect.stringContaining('La suppression du logo a échoué')))

    expect(screen.getByTestId('organization-logo-preview')).toHaveAttribute('src', 'https://cdn.example/actuel.webp')
    expect(screen.getByTestId('organization-logo-remove-button')).toBeEnabled()
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it('envoi en cours : la zone reste bloquée après un changement d’étape, et la saisie dans un autre champ garde le focus', async () => {
    let finish!: (value: unknown) => void
    post.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    renderField('')

    await userEvent.upload(screen.getByTestId('organization-logo-input'), file)
    await userEvent.click(screen.getByLabelText('Nom'))
    expect(screen.getByTestId('organization-logo-input')).toBeDisabled()
    await act(async () => finish({ data: { data: { logo: 'https://cdn.example/a.webp' } } }))
    await waitFor(() => expect(screen.getByTestId('organization-logo-input')).toBeEnabled())
    expect(screen.getByLabelText('Nom')).toHaveFocus()

    post.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    await userEvent.upload(screen.getByTestId('organization-logo-input'), file)
    await userEvent.click(screen.getByRole('button', { name: 'changer d’étape' }))
    expect(screen.getByTestId('organization-logo-input')).toBeDisabled()
    await act(async () => finish({ data: { data: { logo: 'https://cdn.example/b.webp' } } }))
    await waitFor(() => expect(screen.getByTestId('organization-logo-input')).toBeEnabled())
    expect(screen.getByTestId('organization-logo-preview')).toHaveAttribute('src', 'https://cdn.example/b.webp')
  })
})
