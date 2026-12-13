import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import api from '@/services/api'
import { MagicLinkTTLCard } from '../MagicLinkTTLCard'

// Durées des liens de connexion : administrateur (1 min – 7 j), membre (1 min – 30 j).
// API simulée (mock global de setup.ts), hooks réels.

// Valeurs distinctes des défauts du formulaire (24 h, 7 j) : on attend la vraie config.
const CONFIG = { adminTTL: 2 * 86400, userTTL: 10 * 86400, sessionTTL: 7200, memberSessionTTL: 2592000 }

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MagicLinkTTLCard />
    </QueryClientProvider>,
  )
}

const save = () => screen.getByRole('button', { name: 'Sauvegarder' })
const reset = () => screen.getByRole('button', { name: 'Réinitialiser' })
const adminField = () => screen.getByLabelText('Connexion Administrateur')
const userField = () => screen.getByLabelText('Connexion Membre')

describe('MagicLinkTTLCard', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset().mockResolvedValue({ data: { data: CONFIG } })
    vi.mocked(api.put).mockReset().mockImplementation(async (_url, body) => ({ data: { data: body } }))
  })

  it.each([
    ['admin', adminField, 'Saisissez un nombre entier pour la connexion administrateur.'],
    ['membre', userField, 'Saisissez un nombre entier pour la connexion membre.'],
  ])('lien %s « 1.5 » ⇒ champ aria-invalid relié à son message, enregistrement bloqué avec motif, réinitialisation possible', async (_label, field, reason) => {
    renderCard()
    await waitFor(() => expect(adminField()).toHaveValue(2))
    expect(field()).not.toHaveAttribute('aria-invalid')

    fireEvent.change(field(), { target: { value: '1.5' } })

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Saisissez un nombre entier.')
    expect(field()).toHaveAttribute('aria-invalid', 'true')
    expect(field()).toHaveAttribute('aria-describedby', alert.id)
    const motif = screen.getByText(reason)
    expect(save()).toBeDisabled()
    expect(save()).toHaveAttribute('aria-describedby', motif.id)

    // Jamais tronqué en silence : rien n'est enregistré, et « Réinitialiser » rend la valeur enregistrée.
    expect(reset()).toBeEnabled()
    fireEvent.click(reset())
    expect(adminField()).toHaveValue(2)
    expect(userField()).toHaveValue(10)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(api.put).not.toHaveBeenCalled()
  })

  it('valeur entière valide ⇒ enregistrée en secondes', async () => {
    renderCard()
    await waitFor(() => expect(adminField()).toHaveValue(2))
    fireEvent.change(adminField(), { target: { value: '3' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.click(save())
    await waitFor(() => expect(api.put).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ adminTTL: 3 * 86400, userTTL: 10 * 86400 })))
  })
})
