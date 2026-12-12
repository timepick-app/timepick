import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Mock } from 'vitest'
import { ExportButton } from '../ExportButton'
import api from '@/services/api'
import { toast } from '../../../services/toast.service'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

vi.mock('@/services/api', () => ({
  default: { get: vi.fn() }
}))

describe('ExportButton', () => {
  const mockEventId = 'test-event-123'

  const mockApiSuccess = () => {
    ;(api.get as unknown as Mock).mockResolvedValue({
      data: new Blob(['csv content'], { type: 'text/csv' }),
      headers: { 'content-disposition': 'attachment; filename="2026-01-21-utilisateurs.csv"' }
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('Export réservations (existant)', () => {
    it('affiche le bouton avec le texte visible', () => {
      render(<ExportButton eventId={mockEventId} exportType="reservations" />)

      expect(screen.getByText('Export CSV')).toBeVisible()
      expect(screen.getByRole('button')).toBeVisible()
    })

    it('est désactivé si la prop disabled est true', () => {
      render(<ExportButton eventId={mockEventId} exportType="reservations" disabled />)

      expect(screen.getByRole('button')).toBeDisabled()
    })

    it('est un élément button', () => {
      render(<ExportButton eventId={mockEventId} exportType="reservations" />)

      expect(screen.getByRole('button').tagName).toBe('BUTTON')
    })

    it("appelle l'API réservations avec le bon chemin et responseType blob", async () => {
      mockApiSuccess()

      render(<ExportButton eventId={mockEventId} exportType="reservations" />)
      fireEvent.click(screen.getByText(/Export CSV/))

      await waitFor(() => {
        expect(api.get).toHaveBeenCalled()
      })

      const mockGet = api.get as unknown as Mock
      const [url, options] = mockGet.mock.calls[0] as [string, { params: Record<string, string>; responseType: string }]
      expect(url).toBe('/admin/events/test-event-123/export/reservations')
      expect(options.responseType).toBe('blob')
    })
  })

  describe('Export utilisateurs (nouveau)', () => {
    it("utilise les filtres actuels pour l'export utilisateurs", async () => {
      mockApiSuccess()

      render(<ExportButton exportType="users" filters={{ search: 'marie', role: 'user' }} />)
      fireEvent.click(screen.getByText(/Export CSV/))

      await waitFor(() => {
        expect(api.get).toHaveBeenCalled()
      })

      const mockGet = api.get as unknown as Mock
      const [url, options] = mockGet.mock.calls[0] as [string, { params: Record<string, string>; responseType: string }]
      expect(url).toBe('/admin/users/export')
      expect(options.params.search).toBe('marie')
      expect(options.params.role).toBe('user')
      expect(options.responseType).toBe('blob')
    })

    it("gère l'export utilisateurs sans filtres", async () => {
      mockApiSuccess()

      render(<ExportButton exportType="users" />)
      fireEvent.click(screen.getByText(/Export CSV/))

      await waitFor(() => {
        expect(api.get).toHaveBeenCalled()
      })

      const mockGet = api.get as unknown as Mock
      const [url, options] = mockGet.mock.calls[0] as [string, { params: Record<string, string>; responseType: string }]
      expect(url).toBe('/admin/users/export')
      expect(options.params.search).toBeUndefined()
      expect(options.params.role).toBeUndefined()
    })

    it('affiche un toast de succès après export utilisateurs', async () => {
      mockApiSuccess()

      render(<ExportButton exportType="users" />)
      fireEvent.click(screen.getByText(/Export CSV/))

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith('Export réussi : 2026-01-21-utilisateurs.csv')
      })
    })

    it("affiche un toast d'erreur en cas d'échec de l'export", async () => {
      ;(api.get as unknown as Mock).mockRejectedValue(new Error('network error'))

      render(<ExportButton exportType="users" />)
      fireEvent.click(screen.getByText(/Export CSV/))

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith("L'export a échoué. Aucune donnée n'a été modifiée : réessayez.")
      })
    })

    it("affiche le message du serveur, relu dans le corps Blob, si son code est montrable", async () => {
      ;(api.get as unknown as Mock).mockRejectedValue(
        blobError({ error: { code: 'RATE_LIMITED', message: 'Trop de requêtes, patientez 30 secondes.' } }),
      )

      render(<ExportButton exportType="users" />)
      fireEvent.click(screen.getByText(/Export CSV/))

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Trop de requêtes, patientez 30 secondes.')
      })
    })

    it("n'affiche jamais un message serveur sans code montrable (R14 ter)", async () => {
      ;(api.get as unknown as Mock).mockRejectedValue(blobError({ error: 'Erreur lors de la génération du CSV' }))

      render(<ExportButton exportType="users" />)
      fireEvent.click(screen.getByText(/Export CSV/))

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith("L'export a échoué. Aucune donnée n'a été modifiée : réessayez.")
      })
    })

    it('utilise un nom de repli si content-disposition absent', async () => {
      ;(api.get as unknown as Mock).mockResolvedValue({
        data: new Blob(['x'], { type: 'text/csv' }),
        headers: {}
      })

      render(<ExportButton exportType="users" />)
      fireEvent.click(screen.getByText(/Export CSV/))

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith(
          expect.stringMatching(/^Export réussi : \d{4}-\d{2}-\d{2}-utilisateurs\.csv$/)
        )
      })
    })

    it('est désactivé pendant le chargement', async () => {
      let resolveApi: (value: unknown) => void = () => {}
      ;(api.get as unknown as Mock).mockReturnValue(
        new Promise((resolve) => {
          resolveApi = resolve
        })
      )

      render(<ExportButton exportType="users" />)

      const button = screen.getByRole('button')
      expect(button).not.toBeDisabled()

      fireEvent.click(button)

      expect(screen.getByRole('button')).toBeDisabled()

      resolveApi({
        data: new Blob(['csv'], { type: 'text/csv' }),
        headers: { 'content-disposition': 'attachment; filename="test.csv"' }
      })

      await waitFor(() => {
        expect(screen.getByText('Export CSV')).toBeInTheDocument()
      })
    })

    it('passe les valeurs brutes comme params axios (encodage géré par axios)', async () => {
      mockApiSuccess()

      render(<ExportButton exportType="users" filters={{ search: 'Jean Dupont', role: 'admin' }} />)
      fireEvent.click(screen.getByText(/Export CSV/))

      await waitFor(() => {
        expect(api.get).toHaveBeenCalled()
      })

      const mockGet = api.get as unknown as Mock
      const [url, options] = mockGet.mock.calls[0] as [string, { params: Record<string, string>; responseType: string }]
      expect(url).toBe('/admin/users/export')
      // axios gère l'encodage URL — on asserter les valeurs brutes
      expect(options.params.search).toBe('Jean Dupont')
      expect(options.params.role).toBe('admin')
    })
  })

  describe('Export réservations avec eventId manquant', () => {
    it('affiche une erreur si eventId manquant pour export réservations', async () => {
      render(<ExportButton exportType="reservations" />)
      fireEvent.click(screen.getByText(/Export CSV/))

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith("ID événement manquant pour l'export")
      })
    })
  })

  describe('Export des heures', () => {
    const openMenu = async () => {
      const user = userEvent.setup()
      render(<ExportButton exportType="hours" exerciseId="x-2526" size="sm" />)
      await user.click(screen.getByRole('button', { name: 'Exporter' }))
      return user
    }

    it.each([
      ['Synthèse par membre', 'summary'],
      ['Détail par créneau et déclaration', 'detail'],
    ])("« %s » demande l'export %s de l'exercice reçu", async (label, format) => {
      mockApiSuccess()
      const user = await openMenu()

      await user.click(screen.getByRole('menuitem', { name: label }))

      await waitFor(() => {
        expect(api.get).toHaveBeenCalledWith('/admin/hours/export', {
          params: { exerciseId: 'x-2526', format },
          responseType: 'blob',
        })
      })
      expect(toast.success).toHaveBeenCalled()
    })

    it('propose exactement les deux formats', async () => {
      await openMenu()

      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Synthèse par membre',
        'Détail par créneau et déclaration',
      ])
    })

    it("affiche le message du serveur pour un exercice supprimé entre-temps", async () => {
      ;(api.get as unknown as Mock).mockRejectedValue(
        blobError({ error: { code: 'EXERCISE_NOT_FOUND', message: "Cet exercice n'existe plus." } }),
      )
      const user = await openMenu()

      await user.click(screen.getByRole('menuitem', { name: 'Détail par créneau et déclaration' }))

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith("Cet exercice n'existe plus.")
      })
    })
  })
})

/**
 * Rejet axios d'une requête `responseType: 'blob'` : le corps JSON de
 * l'erreur arrive en Blob. `text()` est fourni explicitement, l'environnement
 * de test ne l'implémentant pas de façon fiable.
 */
function blobError(body: unknown) {
  const payload = JSON.stringify(body)
  const blob = new Blob([payload], { type: 'application/json' })
  Object.defineProperty(blob, 'text', { value: () => Promise.resolve(payload), configurable: true })
  return { isAxiosError: true, response: { status: 404, data: blob } }
}
