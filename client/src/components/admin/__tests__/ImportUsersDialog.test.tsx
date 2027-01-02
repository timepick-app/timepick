import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Mock } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ImportUsersDialog } from '../ImportUsersDialog'
import api from '@/services/api'

vi.mock('@/services/api', () => ({ default: { post: vi.fn() } }))

// Le mock global (client/src/test/setup.ts) n'expose que des vi.fn() anonymes,
// inobservables depuis le test — re-mock local pour asserter les appels (et,
// pour l'essentiel de ce fichier, leur ABSENCE : R8, un seul canal).
const { toastError, toastWarning, toastSuccess } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastWarning: vi.fn(),
}))
vi.mock('sonner', () => ({
  toast: { success: toastSuccess, error: toastError, warning: toastWarning, info: vi.fn(), dismiss: vi.fn() },
}))

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
)
/** Rend le bouton et ouvre la fenêtre. */
const openDialog = () => {
  render(<ImportUsersDialog />, { wrapper })
  fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }))
}
const csvFile = () => new File(['email;first_name\nimport-x@x.fr;X'], 'u.csv', { type: 'text/csv' })

describe('ImportUsersDialog', () => {
  beforeEach(() => vi.clearAllMocks())

  it("affiche l'aperçu et désactive Confirmer si erreurs", async () => {
    ;(api.post as unknown as Mock).mockResolvedValue({
      data: { summary: { total: 1, created: 0, updated: 0, unchanged: 0, invited: 0, errors: 1, ignoredColumns: [], newGroups: [] }, rows: [{ line: 2, email: 'x', action: 'error', error: 'Format de téléphone invalide' }] },
    })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    await waitFor(() => expect(screen.getByText('u.csv : 1 ligne à corriger sur 1.')).toBeInTheDocument())
    expect(screen.getByText(/Confirmer l'import/)).toBeDisabled()
  })

  it('annonce les groupes que l’import va créer', async () => {
    ;(api.post as unknown as Mock).mockResolvedValue({
      data: { summary: { total: 1, created: 1, updated: 0, unchanged: 0, invited: 0, errors: 0, ignoredColumns: [], newGroups: ['Fêtes', 'Jardin'] }, rows: [] },
    })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    expect(await screen.findByText('2 nouveaux groupes seront créés : Fêtes, Jardin.')).toBeInTheDocument()
  })

  it('nomme les groupes que des membres vont perdre', async () => {
    ;(api.post as unknown as Mock).mockResolvedValue({
      data: {
        summary: { total: 2, created: 0, updated: 2, unchanged: 0, invited: 0, errors: 0, ignoredColumns: [], newGroups: [] },
        rows: [
          { line: 2, email: 'a@x.fr', name: 'Anne', action: 'update', removedGroups: ['Fêtes', 'Jardin'] },
          { line: 3, email: 'b@x.fr', action: 'update' },
        ],
      },
    })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    expect(await screen.findByRole('alert')).toHaveTextContent(/1 membre perdra des groupes absents du fichier :\s?Anne \(a@x.fr\) : Fêtes, Jardin/)
    expect(screen.getByRole('alert')).not.toHaveTextContent('b@x.fr')
  })

  it("confirme avec invitation cochée → import réel sendInvitation=true", async () => {
    ;(api.post as unknown as Mock)
      .mockResolvedValueOnce({ data: { summary: { total: 1, created: 1, updated: 0, unchanged: 0, invited: 0, errors: 0, ignoredColumns: [], newGroups: [] }, rows: [{ line: 2, email: 'import-x@x.fr', action: 'create' }] } })
      .mockResolvedValueOnce({ data: { summary: { total: 1, created: 1, updated: 0, unchanged: 0, invited: 1, errors: 0, ignoredColumns: [], newGroups: [] }, rows: [] } })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    await waitFor(() => expect(screen.getByText(/Confirmer l'import/)).toBeEnabled())
    fireEvent.click(screen.getByRole('checkbox')) // cocher l'invitation
    fireEvent.click(screen.getByText(/Confirmer l'import/))
    await waitFor(() => {
      const calls = (api.post as unknown as Mock).mock.calls
      expect(calls[0][2].params).toEqual({ dryRun: true, sendInvitation: false })
      expect(calls[1][2].params).toEqual({ dryRun: false, sendInvitation: true })
    })
  })

  // R8 — un seul canal : la liste inline (rapport ligne par ligne, `role="alert"`)
  // annonce déjà cet échec ; plus de toast en double (canal déplacé, pas de lot C).
  it('422 (avec summary) → rapport réaffiché en ligne, sans toast', async () => {
    ;(api.post as unknown as Mock)
      .mockResolvedValueOnce({ data: { summary: { total: 1, created: 1, updated: 0, unchanged: 0, invited: 0, errors: 0, ignoredColumns: [], newGroups: [] }, rows: [] } })
      .mockRejectedValueOnce({ response: { data: { summary: { total: 1, created: 0, updated: 0, unchanged: 0, invited: 0, errors: 1, ignoredColumns: [], newGroups: [] }, rows: [{ line: 2, email: 'x', action: 'error', error: 'Téléphone invalide' }] } } })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    await waitFor(() => expect(screen.getByText(/Confirmer l'import/)).toBeEnabled())
    fireEvent.click(screen.getByText(/Confirmer l'import/))
    expect(await screen.findByText(/Ligne 2/)).toBeInTheDocument()
    expect(toastError).not.toHaveBeenCalled()
  })

  // L'endpoint d'import répond en forme plate, sans code (`{ error: "phrase" }`) :
  // son message n'atteint donc pas l'écran, c'est la phrase de l'appelant qui
  // s'affiche. Ce qui reste vérifié ici est la discrimination qui compte — un 500
  // n'est pas un rapport de lignes en erreur.
  it('500 (sans summary) → phrase de repli, pas « lignes en erreur »', async () => {
    ;(api.post as unknown as Mock)
      .mockResolvedValueOnce({ data: { summary: { total: 1, created: 1, updated: 0, unchanged: 0, invited: 0, errors: 0, ignoredColumns: [], newGroups: [] }, rows: [] } })
      .mockRejectedValueOnce({ response: { data: { error: "Erreur lors de l'import" } } })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    await waitFor(() => expect(screen.getByText(/Confirmer l'import/)).toBeEnabled())
    fireEvent.click(screen.getByText(/Confirmer l'import/))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "L'import a échoué. Aucun membre n'a été importé, corrigez le fichier et réessayez.",
    )
    expect(screen.queryByText("Erreur lors de l'import")).toBeNull()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('avertissement invitations (Bug 6) → toast.warning si invited < created', async () => {
    ;(api.post as unknown as Mock)
      .mockResolvedValueOnce({ data: { summary: { total: 2, created: 2, updated: 0, unchanged: 0, invited: 0, errors: 0, ignoredColumns: [], newGroups: [] }, rows: [] } })
      .mockResolvedValueOnce({ data: { summary: { total: 2, created: 2, updated: 0, unchanged: 0, invited: 0, errors: 0, ignoredColumns: [], newGroups: [] }, rows: [] } })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByText(/Confirmer l'import/))
    await waitFor(() => expect(toastWarning).toHaveBeenCalled())
    expect(toastWarning.mock.calls[0][0]).toContain('2 invitations non envoyées')
  })

  it("erreur d'analyse → reste dans la fenêtre avec le nom du fichier, sans toast ni aperçu", async () => {
    ;(api.post as unknown as Mock).mockRejectedValueOnce({
      response: { data: { error: 'La colonne « email » est introuvable.', code: 'CSV_FORMAT_ERROR' } },
    })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('u.csv')
    expect(alert).toHaveTextContent('La colonne « email » est introuvable.')
    expect(screen.getByRole('dialog', { name: 'Importer des membres' })).toBeInTheDocument()
    expect(toastError).not.toHaveBeenCalled()
  })

  it("message serveur sans code → phrase de repli", async () => {
    ;(api.post as unknown as Mock).mockRejectedValueOnce({ response: { data: { error: 'raw failure' } } })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    expect(await screen.findByRole('alert')).toHaveTextContent("L'analyse du fichier a échoué.")
    expect(screen.queryByText('raw failure')).toBeNull()
  })

  it('accepte un .csv que le poste déclare comme classeur Excel', async () => {
    ;(api.post as unknown as Mock).mockResolvedValue({
      data: { summary: { total: 1, created: 1, updated: 0, unchanged: 0, invited: 0, errors: 0, ignoredColumns: ['Commission'], newGroups: [] }, rows: [] },
    })
    openDialog()
    const file = new File(['e-mail\na@x.fr'], 'membres.CSV', { type: 'application/vnd.ms-excel' })
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [file] } })
    expect(await screen.findByText('Colonne non reconnue, elle ne sera pas importée : Commission.')).toBeInTheDocument()
  })

  it('nomme la personne d’une ligne sans adresse et pose le focus sur le titre de l’aperçu', async () => {
    ;(api.post as unknown as Mock).mockResolvedValue({
      data: {
        summary: { total: 3, created: 1, updated: 0, unchanged: 0, invited: 0, errors: 2, ignoredColumns: [], newGroups: [] },
        rows: [
          { line: 2, email: '', name: 'Anne Dupont', action: 'error', error: "L'e-mail est requis" },
          { line: 3, email: 'b@x', action: 'error', error: "Format d'e-mail invalide" },
        ],
      },
    })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    expect(await screen.findByText("Ligne 2, Anne Dupont : L'e-mail est requis")).toBeInTheDocument()
    expect(screen.getByText("Ligne 3 (b@x) : Format d'e-mail invalide")).toBeInTheDocument()
    expect(screen.getByText('u.csv : 2 lignes à corriger sur 3.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: "Aperçu de l'import" })).toHaveFocus()
  })

  it('dit que l’import est en cours, puis ne cite que ce qui a changé', async () => {
    let finish!: (value: unknown) => void
    const summary = { total: 3, created: 0, updated: 3, unchanged: 0, invited: 0, errors: 0, ignoredColumns: [], newGroups: [] }
    ;(api.post as unknown as Mock)
      .mockResolvedValueOnce({ data: { summary, rows: [] } })
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    expect(await screen.findByText('u.csv : 3 membres à mettre à jour.')).toBeInTheDocument()
    fireEvent.click(screen.getByText(/Confirmer l'import/))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Import de 3 membres en cours…'))
    finish({ data: { summary, rows: [] } })
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Import réussi : 3 membres mis à jour'))
  })

  it.each([
    [{ created: 1, updated: 2, unchanged: 44 }, 'u.csv : 1 membre à créer, 2 à mettre à jour, 44 inchangés.', true],
    [{ created: 0, updated: 1, unchanged: 1 }, 'u.csv : 1 membre à mettre à jour, 1 inchangé.', true],
    [{ created: 0, updated: 0, unchanged: 47 }, 'u.csv : 47 membres inchangés.', false],
  ])('décompte %o', async (counts, text, confirmable) => {
    ;(api.post as unknown as Mock).mockResolvedValue({
      data: { summary: { total: 47, invited: 0, errors: 0, ignoredColumns: [], newGroups: [], ...counts }, rows: [] },
    })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    expect(await screen.findByText(text)).toBeInTheDocument()
    const confirm = screen.getByRole('button', { name: "Confirmer l'import" })
    if (confirmable) expect(confirm).toBeEnabled()
    else expect(confirm).toHaveAccessibleDescription(/identique à ce qui est déjà enregistré/)
  })

  it('montre chaque changement et avertit des rôles administrateur donnés ou retirés', async () => {
    ;(api.post as unknown as Mock).mockResolvedValue({
      data: {
        summary: { total: 3, created: 1, updated: 2, unchanged: 0, invited: 0, errors: 0, ignoredColumns: [], newGroups: [] },
        rows: [
          { line: 2, email: 'n@x.fr', name: 'Neuf', action: 'create', newRole: 'admin' },
          { line: 3, email: 'a@x.fr', name: 'Anne', action: 'update', newRole: 'user', changes: [{ field: 'role', from: 'admin', to: 'user' }] },
          { line: 4, email: 'b@x.fr', name: 'Bob', action: 'update', changes: [{ field: 'phone', from: null, to: '0612345678' }, { field: 'groups', from: 'Fêtes', to: null }] },
        ],
      },
    })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    const [granted, removed] = await screen.findAllByRole('alert')
    expect(granted).toHaveTextContent('1 personne aura le rôle administrateur, avec accès à toutes les fiches :Neuf (n@x.fr)')
    expect(removed).toHaveTextContent('1 administrateur deviendra simple membre :Anne (a@x.fr)')
    const details = screen.getByText('Voir les changements (2 membres)').closest('details')
    expect(details).not.toHaveAttribute('open')
    expect(details).toHaveTextContent('Rôle : Administrateur → Membre')
    expect(details).toHaveTextContent('Téléphone : non renseigné → 0612345678')
    expect(details).toHaveTextContent('Groupes : Fêtes → aucun')
  })

  it('« Choisir un autre fichier » revient au choix du fichier', async () => {
    ;(api.post as unknown as Mock).mockResolvedValue({
      data: { summary: { total: 1, created: 0, updated: 0, unchanged: 0, invited: 0, errors: 1, ignoredColumns: [], newGroups: [] }, rows: [{ line: 2, email: 'x', action: 'error', error: 'E-mail invalide' }] },
    })
    openDialog()
    fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [csvFile()] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Choisir un autre fichier' }))
    expect(screen.getByTestId('import-file-input')).toBeInTheDocument()
    expect(screen.queryByText(/Ligne 2/)).toBeNull()
  })
})
