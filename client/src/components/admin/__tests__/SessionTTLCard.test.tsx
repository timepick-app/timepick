import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import api from '@/services/api'
import { SessionTTLCard } from '../SessionTTLCard'

// AD-9 : deux durées — session administrateur (5 min – 24 h) et session membre
// (1 – 90 jours). API simulée (mock global de setup.ts), hooks réels.

// Valeurs distinctes des défauts du formulaire (2 h, 30 j) : on attend la vraie config.
const CONFIG = { adminTTL: 86400, userTTL: 604800, sessionTTL: 10800, memberSessionTTL: 1209600 }

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SessionTTLCard />
    </QueryClientProvider>,
  )
}

const save = () => screen.getByRole('button', { name: 'Sauvegarder' })
const memberField = () => screen.getByLabelText('Session Membre')
const adminField = () => screen.getByLabelText('Session Administrateur')

describe('SessionTTLCard', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset().mockResolvedValue({ data: { data: CONFIG } })
    vi.mocked(api.put).mockReset().mockImplementation(async (_url, body) => ({ data: { data: body } }))
  })

  it('affiche les deux durées, chacune dans son unité (3 heures, 14 jours)', async () => {
    renderCard()
    await waitFor(() => expect(adminField()).toHaveValue(3))
    expect(memberField()).toHaveValue(14)
    expect(screen.getAllByRole('combobox').map((c) => c.textContent)).toEqual(['heures', 'jours'])
    // Formulaire inchangé : rien à enregistrer, pas de motif (garde d'idempotence).
    expect(save()).toBeDisabled()
    expect(save()).not.toHaveAttribute('aria-describedby')
  })

  it.each([
    ['0', 'La session membre doit durer entre 1 et 90 jours pour enregistrer.'],
    ['91', 'La session membre doit durer entre 1 et 90 jours pour enregistrer.'],
    ['', 'Saisissez un nombre entier pour la session membre.'],
    ['1.5', 'Saisissez un nombre entier pour la session membre.'],
  ])('session membre « %s » jours ⇒ bouton bloqué, motif affiché avant lui et rattaché', async (value, reason) => {
    renderCard()
    await waitFor(() => expect(memberField()).toHaveValue(14))
    fireEvent.change(memberField(), { target: { value } })

    const motif = screen.getByText(reason)
    expect(save()).toBeDisabled()
    expect(save()).toHaveAttribute('aria-describedby', motif.id)
    // R11 : le motif précède le bouton dans l'ordre du DOM.
    expect(motif.compareDocumentPosition(save()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it.each([
    ['0', 'La durée doit être comprise entre 1 et 90 jours.'],
    ['91', 'La durée doit être comprise entre 1 et 90 jours.'],
    ['', 'Saisissez un nombre entier.'],
    ['1.5', 'Saisissez un nombre entier.'],
  ])('session membre « %s » ⇒ champ aria-invalid, message sous le champ et relié (E1)', async (value, message) => {
    renderCard()
    await waitFor(() => expect(memberField()).toHaveValue(14))
    // R12a : champ non modifié ⇒ aucune erreur.
    expect(memberField()).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    fireEvent.change(memberField(), { target: { value } })

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(message)
    expect(alert).toHaveClass('text-destructive')
    expect(memberField()).toHaveAttribute('aria-invalid', 'true')
    expect(memberField()).toHaveAttribute('aria-describedby', alert.id)
    expect(adminField()).not.toHaveAttribute('aria-invalid')
    // Sous le champ : le message suit le champ dans le DOM.
    expect(memberField().compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(save()).toBeDisabled()
  })

  it('session administrateur invalide ⇒ erreur propre au champ administrateur, membre intact', async () => {
    renderCard()
    await waitFor(() => expect(adminField()).toHaveValue(3))
    fireEvent.change(adminField(), { target: { value: '25' } })

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('La durée doit être comprise entre 5 minutes et 24 heures.')
    expect(adminField()).toHaveAttribute('aria-invalid', 'true')
    expect(adminField()).toHaveAttribute('aria-describedby', alert.id)
    expect(memberField()).not.toHaveAttribute('aria-invalid')
    expect(save()).toBeDisabled()
  })

  it('session administrateur au-delà de 24 heures ⇒ motif propre à la session administrateur', async () => {
    renderCard()
    await waitFor(() => expect(adminField()).toHaveValue(3))
    fireEvent.change(adminField(), { target: { value: '25' } })
    expect(screen.getByText('La session administrateur doit durer entre 5 minutes et 24 heures pour enregistrer.')).toBeInTheDocument()
    expect(save()).toBeDisabled()
  })

  it('bornes incluses : 1 et 90 jours s’enregistrent ; le corps porte les quatre durées', async () => {
    renderCard()
    await waitFor(() => expect(memberField()).toHaveValue(14))

    fireEvent.change(memberField(), { target: { value: '90' } })
    expect(save()).toBeEnabled()
    fireEvent.click(save())
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/admin/config/magic-link', { ...CONFIG, memberSessionTTL: 90 * 86400 }),
    )

    fireEvent.change(memberField(), { target: { value: '1' } })
    await waitFor(() => expect(save()).toBeEnabled())
    fireEvent.click(save())
    await waitFor(() =>
      expect(api.put).toHaveBeenLastCalledWith('/admin/config/magic-link', { ...CONFIG, memberSessionTTL: 86400 }),
    )
  })

  it('« Réinitialiser » remet les valeurs enregistrées, même après un champ vidé', async () => {
    renderCard()
    await waitFor(() => expect(memberField()).toHaveValue(14))
    fireEvent.change(memberField(), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Réinitialiser' }))
    expect(memberField()).toHaveValue(14)
    expect(save()).toBeDisabled()
  })
})
