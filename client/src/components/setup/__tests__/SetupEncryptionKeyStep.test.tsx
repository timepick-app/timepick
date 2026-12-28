import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SetupEncryptionKeyStep } from '../SetupEncryptionKeyStep'

describe('SetupEncryptionKeyStep', () => {
  it('"Continuer" appelle onDone', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    render(<SetupEncryptionKeyStep onDone={onDone} />)

    await user.click(screen.getByTestId('encryption-key-continue-btn'))
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('le bouton "Continuer" est toujours actif (pas de checkbox)', () => {
    render(<SetupEncryptionKeyStep onDone={vi.fn()} />)
    expect(screen.getByTestId('encryption-key-continue-btn')).toBeEnabled()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })
})
