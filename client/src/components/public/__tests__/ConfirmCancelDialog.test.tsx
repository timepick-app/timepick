import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { ConfirmCancelDialog } from '../ConfirmCancelDialog'
import { setOrgTimezone } from '@/lib/orgTime'

setOrgTimezone('Europe/Paris')

describe('ConfirmCancelDialog', () => {
  const defaultProps = {
    open: true,
    slot: { startTime: '2027-01-06T09:00:00Z', endTime: '2027-01-06T11:00:00Z', description: 'Buvette' },
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
  }

  it('affiche le message de confirmation', () => {
    render(<ConfirmCancelDialog {...defaultProps} />)

    expect(screen.getByText(/confirmer l'annulation/i)).toBeVisible()
    expect(screen.getByText(/êtes-vous sûr de vouloir annuler/i)).toBeVisible()
  })

  it('est exposé en alertdialog nommé par son titre et décrit par son texte', () => {
    render(<ConfirmCancelDialog {...defaultProps} />)

    const dialog = screen.getByRole('alertdialog', { name: "Confirmer l'annulation" })
    expect(dialog).toHaveAccessibleDescription(/êtes-vous sûr de vouloir annuler/i)
  })

  it('nomme la réservation qui sera annulée', () => {
    const { rerender } = render(<ConfirmCancelDialog {...defaultProps} />)
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(/mer\. 6 janvier, 10:00 → 12:00 · Buvette/)

    // Sans description : ni séparateur orphelin, ni jour perdu.
    rerender(<ConfirmCancelDialog {...defaultProps} slot={{ ...defaultProps.slot, description: undefined }} />)
    expect(screen.getByRole('alertdialog')).not.toHaveTextContent('·')
  })

  it('affiche le message informatif sur la libération de place', () => {
    render(<ConfirmCancelDialog {...defaultProps} />)

    expect(screen.getByText(/votre place sera libérée/i)).toBeVisible()
  })

  it('affiche le bouton "Non, garder ma réservation"', () => {
    render(<ConfirmCancelDialog {...defaultProps} />)

    expect(screen.getByText(/non, garder ma réservation/i)).toBeVisible()
  })

  it('affiche le bouton "Oui, annuler"', () => {
    render(<ConfirmCancelDialog {...defaultProps} />)

    expect(screen.getByText(/oui, annuler/i)).toBeVisible()
  })

  it('appelle onConfirm quand on clique sur "Oui, annuler"', () => {
    const onConfirm = vi.fn()
    render(<ConfirmCancelDialog {...defaultProps} onConfirm={onConfirm} />)

    fireEvent.click(screen.getByText(/oui, annuler/i))
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it('appelle onCancel quand on clique sur "Non, garder ma réservation"', () => {
    const onCancel = vi.fn()
    render(<ConfirmCancelDialog {...defaultProps} onCancel={onCancel} />)

    fireEvent.click(screen.getByText(/non, garder ma réservation/i))
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it('désactive les boutons quand isCancelling=true', () => {
    render(<ConfirmCancelDialog {...defaultProps} isCancelling={true} />)

    expect(screen.getByTestId('cancel-dialog-confirm-button')).toBeDisabled()
    expect(screen.getByTestId('cancel-dialog-keep-button')).toBeDisabled()
  })

  it('affiche "Annulation..." quand isCancelling=true', () => {
    render(<ConfirmCancelDialog {...defaultProps} isCancelling={true} />)

    expect(screen.getByText(/annulation.../i)).toBeVisible()
  })

  it("n'affiche pas le dialog quand open=false", () => {
    render(<ConfirmCancelDialog {...defaultProps} open={false} />)

    expect(screen.queryByText(/confirmer l'annulation/i)).not.toBeInTheDocument()
  })
})
