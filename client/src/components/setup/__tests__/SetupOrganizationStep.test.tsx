import { useState } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AxiosError, AxiosHeaders } from 'axios'
import { ERROR_CODES, type AllowedTimezone } from '@timepick/shared'
import { SetupOrganizationStep } from '../SetupOrganizationStep'
import type { SetupOrganizationDraft, SetupOrganizationSaved } from '../SetupOrganizationStep'
import {
  saveSetupOrganization,
  uploadSetupOrganizationLogo,
  deleteSetupOrganizationLogo,
} from '@/services/setup.service'
import { saveOrganizationTimezone } from '@/services/settings.service'
import { getOrgTimezone, setOrgTimezone } from '@/lib/orgTime'
// Mock sonner pour pouvoir ASSERTER le toast d'erreur (vi.hoisted évite la TDZ).
const { mockToastError } = vi.hoisted(() => ({ mockToastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: mockToastError, success: vi.fn() } }))

// Tiptap/ProseMirror est inutilisable sous jsdom — cf. @/test/mockRichTextEditor.
vi.mock('@/components/ui/rich-text-editor', () => import('@/test/mockRichTextEditor'))

vi.mock('@/services/setup.service', () => ({
  saveSetupOrganization: vi.fn(),
  uploadSetupOrganizationLogo: vi.fn(),
  deleteSetupOrganizationLogo: vi.fn(),
}))

vi.mock('@/services/settings.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/settings.service')>()),
  saveOrganizationTimezone: vi.fn(),
}))

const mockedSaveSetupOrganization = vi.mocked(saveSetupOrganization)
const mockedUploadSetupOrganizationLogo = vi.mocked(uploadSetupOrganizationLogo)
const mockedDeleteSetupOrganizationLogo = vi.mocked(deleteSetupOrganizationLogo)
const mockedSaveOrganizationTimezone = vi.mocked(saveOrganizationTimezone)

const TIMEZONES: AllowedTimezone[] = [
  { id: 'America/Toronto', utcOffset: '-05:00' },
  { id: 'Europe/Paris', utcOffset: '+01:00' },
  { id: 'UTC', utcOffset: '+00:00' },
]

const emptyDraft: SetupOrganizationDraft = { name: '', description: '', logo: '', timezone: 'Europe/Paris' }
/** Ce que renvoie une instance neuve : identité lue, mais vide. À ne pas
 *  confondre avec `saved: null`, qui veut dire « état enregistré inconnu » —
 *  auquel cas l'étape n'écrit JAMAIS (elle n'a pas de référence). */
const emptySaved: SetupOrganizationSaved = { name: '', description: '' }

/**
 * `SetupOrganizationStep` est entièrement piloté par ses props depuis le
 * refactor du wizard : plus de `useQuery`, plus d'état de saisie local. Ce
 * harnais tient `draft`/`saved` dans un `useState`, comme le fait
 * `SetupWizard` en vrai, et branche `onDraftChange`/`onSaved` dessus.
 */
function OrganizationStepHarness({
  initialDraft = emptyDraft,
  initialSaved = null,
  isLoading = false,
  loadFailed = false,
  timezones = TIMEZONES,
  timezonesLoadFailed = false,
  savedTimezone = 'Europe/Paris',
  onDone,
  onBack,
  onSavedSpy,
  onRetryLoad,
  onTimezoneSavedSpy,
}: {
  initialDraft?: SetupOrganizationDraft
  initialSaved?: SetupOrganizationSaved | null
  isLoading?: boolean
  loadFailed?: boolean
  /** `null` : liste pas (encore) chargée. */
  timezones?: AllowedTimezone[] | null
  timezonesLoadFailed?: boolean
  savedTimezone?: string | null
  onDone: () => void
  onBack?: () => void
  onSavedSpy?: (saved: SetupOrganizationSaved) => void
  onRetryLoad?: () => void
  onTimezoneSavedSpy?: (timezone: string) => void
}) {
  const [draft, setDraft] = useState(initialDraft)
  const [saved, setSaved] = useState(initialSaved)
  const [savedZone, setSavedZone] = useState(savedTimezone)
  return (
    <SetupOrganizationStep
      draft={draft}
      onDraftChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
      saved={saved}
      onSaved={(next) => {
        onSavedSpy?.(next)
        setSaved(next)
      }}
      isLoading={isLoading}
      loadFailed={loadFailed}
      onRetryLoad={onRetryLoad ?? (() => {})}
      timezones={timezones ?? undefined}
      timezonesLoadFailed={timezonesLoadFailed}
      onRetryTimezones={() => {}}
      savedTimezone={savedZone}
      onTimezoneSaved={(zone) => {
        onTimezoneSavedSpy?.(zone)
        setSavedZone(zone)
      }}
      onDone={onDone}
      onBack={onBack}
    />
  )
}

const renderStep = (
  options: {
    initialDraft?: SetupOrganizationDraft
    initialSaved?: SetupOrganizationSaved | null
    isLoading?: boolean
    loadFailed?: boolean
    timezones?: AllowedTimezone[] | null
    timezonesLoadFailed?: boolean
    savedTimezone?: string | null
    withBack?: boolean
  } = {},
) => {
  const { withBack, ...rest } = options
  const onDone = vi.fn()
  const onSavedSpy = vi.fn()
  const onBack = vi.fn()
  const onRetryLoad = vi.fn()
  const onTimezoneSavedSpy = vi.fn()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <OrganizationStepHarness
        {...rest}
        onDone={onDone}
        onSavedSpy={onSavedSpy}
        onRetryLoad={onRetryLoad}
        onTimezoneSavedSpy={onTimezoneSavedSpy}
        onBack={withBack ? onBack : undefined}
      />
    </QueryClientProvider>,
  )
  return { ...utils, onDone, onSavedSpy, onBack, onRetryLoad, onTimezoneSavedSpy, queryClient }
}

/** Refus serveur étiqueté, tel qu'axios le rejette. */
function refusedTimezoneError(): AxiosError {
  const message =
    "Ce fuseau horaire n'est pas proposé par TimePick : le fuseau actuel est conservé. Choisissez-en un dans la liste."
  return new AxiosError('Request failed with status code 400', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 400,
    statusText: 'Bad Request',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: { error: { code: ERROR_CODES.TIMEZONE_NOT_ALLOWED, message } },
  })
}

describe('SetupOrganizationStep', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setOrgTimezone('Europe/Paris')
  })

  it('affiche les champs Nom, Description et Logo, sans bouton "Passer"', () => {
    renderStep()

    expect(screen.getByTestId('org-name-input')).toBeInTheDocument()
    expect(screen.getByTestId('org-description-input')).toBeInTheDocument()
    expect(screen.getByTestId('org-logo-dropzone')).toBeInTheDocument()
    expect(screen.queryByTestId('org-skip-btn')).not.toBeInTheDocument()
    expect(screen.getByTestId('org-continue-btn')).toBeInTheDocument()
  })

  it('un seul bouton d\'avancement, libellé "Continuer" au repos, vide ou rempli', async () => {
    const user = userEvent.setup()
    renderStep({ initialSaved: emptySaved })

    const continueBtn = screen.getByTestId('org-continue-btn')
    expect(continueBtn).toHaveTextContent('Continuer')
    expect(screen.queryByTestId('org-skip-btn')).not.toBeInTheDocument()

    await user.type(screen.getByTestId('org-name-input'), 'Club de padel')
    await user.type(screen.getByTestId('org-description-input'), 'Une description')

    expect(continueBtn).toHaveTextContent('Continuer')
    expect(screen.queryByTestId('org-skip-btn')).not.toBeInTheDocument()
  })

  it('pendant l\'envoi, le bouton passe en "Sauvegarde..." et se désactive', async () => {
    const user = userEvent.setup()
    let resolveSave: () => void = () => {}
    mockedSaveSetupOrganization.mockImplementation(
      () => new Promise<void>((resolve) => { resolveSave = () => resolve() }),
    )
    renderStep({ initialSaved: emptySaved })

    await user.type(screen.getByTestId('org-name-input'), 'Club de padel')
    await user.click(screen.getByTestId('org-continue-btn'))

    await waitFor(() =>
      expect(screen.getByTestId('org-continue-btn')).toHaveTextContent('Sauvegarde...'),
    )
    expect(screen.getByTestId('org-continue-btn')).toBeDisabled()

    resolveSave()
  })

  it('valeurs identiques à ce qui est déjà enregistré : "Continuer" n\'écrit rien', async () => {
    const user = userEvent.setup()
    const { onDone } = renderStep({
      initialDraft: { ...emptyDraft, name: 'Club de padel', description: 'Une description' },
      initialSaved: { name: 'Club de padel', description: 'Une description' },
    })

    await user.click(screen.getByTestId('org-continue-btn'))

    expect(mockedSaveSetupOrganization).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it("formulaire vide et lecture serveur non aboutie (saved=null) : \"Continuer\" n'écrit rien et avance", async () => {
    const user = userEvent.setup()
    const { onDone } = renderStep({ initialDraft: emptyDraft, initialSaved: null })

    await user.click(screen.getByTestId('org-continue-btn'))

    expect(mockedSaveSetupOrganization).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('vider un champ enregistré efface : "Continuer" envoie le vide', async () => {
    const user = userEvent.setup()
    mockedSaveSetupOrganization.mockResolvedValue(undefined)
    const { onDone } = renderStep({
      initialDraft: { ...emptyDraft, name: 'Ancien', description: '<p>Texte</p>' },
      initialSaved: { name: 'Ancien', description: '<p>Texte</p>' },
    })

    await user.clear(screen.getByTestId('org-name-input'))
    await user.click(screen.getByTestId('org-continue-btn'))

    await waitFor(() => {
      expect(mockedSaveSetupOrganization).toHaveBeenCalledWith({
        name: '',
        description: '<p>Texte</p>',
      })
    })
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
  })

  it('onSaved reçoit exactement le payload écrit après un succès', async () => {
    const user = userEvent.setup()
    mockedSaveSetupOrganization.mockResolvedValue(undefined)
    const { onSavedSpy } = renderStep({ initialDraft: emptyDraft, initialSaved: emptySaved })

    await user.type(screen.getByTestId('org-name-input'), 'Club de padel')
    await user.type(screen.getByTestId('org-description-input'), 'Une description')
    await user.click(screen.getByTestId('org-continue-btn'))

    await waitFor(() => {
      expect(onSavedSpy).toHaveBeenCalledWith({
        name: 'Club de padel',
        description: 'Une description',
      })
    })
  })

  it('isLoading désactive la saisie et le bouton "Continuer"', () => {
    renderStep({ isLoading: true })

    expect(screen.getByTestId('org-name-input')).toBeDisabled()
    expect(screen.getByTestId('org-continue-btn')).toBeDisabled()
  })

  // ECH-1 : sans ce verrou, un échec de lecture rouvre la saisie avec un
  // formulaire vide et « Continuer » écrase l'identité réellement en base.
  it("échec de lecture : saisie verrouillée, « Continuer » avance sans rien écrire", async () => {
    const user = userEvent.setup()
    const { onDone } = renderStep({ initialSaved: null, loadFailed: true })

    expect(screen.getByTestId('org-load-error')).toBeInTheDocument()
    expect(screen.getByTestId('org-name-input')).toBeDisabled()

    const continueBtn = screen.getByTestId('org-continue-btn')
    expect(continueBtn).toBeEnabled()
    await user.click(continueBtn)

    expect(mockedSaveSetupOrganization).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('échec de lecture : « Réessayer » relance la lecture serveur', async () => {
    const user = userEvent.setup()
    const { onRetryLoad } = renderStep({ initialSaved: null, loadFailed: true })

    await user.click(screen.getByTestId('org-load-retry-btn'))

    expect(onRetryLoad).toHaveBeenCalledTimes(1)
  })

  it('« Précédent » quitte l\'étape sans rien écrire', async () => {
    const user = userEvent.setup()
    const { onBack, onDone } = renderStep({
      initialDraft: { ...emptyDraft, name: 'Saisie non enregistrée' },
      initialSaved: emptySaved,
      withBack: true,
    })

    await user.click(screen.getByTestId('org-back-btn'))

    expect(onBack).toHaveBeenCalledTimes(1)
    expect(mockedSaveSetupOrganization).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('sans onBack, aucun bouton « Précédent » n\'est rendu', () => {
    renderStep({ initialSaved: emptySaved })

    expect(screen.queryByTestId('org-back-btn')).not.toBeInTheDocument()
  })

  it('un nom seul, sans description, est enregistré sans blocage', async () => {
    const user = userEvent.setup()
    mockedSaveSetupOrganization.mockResolvedValue(undefined)
    const { onDone } = renderStep({ initialDraft: emptyDraft, initialSaved: emptySaved })

    await user.type(screen.getByTestId('org-name-input'), 'Club de padel')
    await user.click(screen.getByTestId('org-continue-btn'))

    await waitFor(() => {
      expect(mockedSaveSetupOrganization).toHaveBeenCalledWith({
        name: 'Club de padel',
        description: '',
      })
    })
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
  })

  it('"Continuer" avec un nom et une description remplis appelle saveSetupOrganization puis onDone', async () => {
    const user = userEvent.setup()
    mockedSaveSetupOrganization.mockResolvedValue(undefined)
    const { onDone } = renderStep({ initialDraft: emptyDraft, initialSaved: emptySaved })

    await user.type(screen.getByTestId('org-name-input'), 'Club de padel')
    await user.type(screen.getByTestId('org-description-input'), 'Une description')
    await user.click(screen.getByTestId('org-continue-btn'))

    await waitFor(() => {
      expect(mockedSaveSetupOrganization).toHaveBeenCalledWith({
        name: 'Club de padel',
        description: 'Une description',
      })
    })
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
  })

  it('une description sans nom part bien à l\'enregistrement, avec name: \'\'', async () => {
    const user = userEvent.setup()
    mockedSaveSetupOrganization.mockResolvedValue(undefined)
    const { onDone } = renderStep({ initialDraft: emptyDraft, initialSaved: emptySaved })

    await user.type(screen.getByTestId('org-description-input'), 'Une description orpheline')
    await user.click(screen.getByTestId('org-continue-btn'))

    await waitFor(() => {
      expect(mockedSaveSetupOrganization).toHaveBeenCalledWith({
        name: '',
        description: 'Une description orpheline',
      })
    })
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
  })

  it("un nom fait uniquement d'espaces est envoyé trimé, comme un nom vide", async () => {
    const user = userEvent.setup()
    mockedSaveSetupOrganization.mockResolvedValue(undefined)
    const { onDone } = renderStep({ initialDraft: emptyDraft, initialSaved: emptySaved })

    await user.type(screen.getByTestId('org-name-input'), '   ')
    await user.type(screen.getByTestId('org-description-input'), 'Une description orpheline')
    await user.click(screen.getByTestId('org-continue-btn'))

    await waitFor(() => {
      expect(mockedSaveSetupOrganization).toHaveBeenCalledWith({
        name: '',
        description: 'Une description orpheline',
      })
    })
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
  })

  it("l'échec de saveSetupOrganization affiche un toast d'erreur sans appeler onDone", async () => {
    const user = userEvent.setup()
    mockedSaveSetupOrganization.mockRejectedValue(new Error('boom'))
    const { onDone } = renderStep({ initialDraft: emptyDraft, initialSaved: emptySaved })

    await user.type(screen.getByTestId('org-name-input'), 'Club de padel')
    await user.click(screen.getByTestId('org-continue-btn'))

    await waitFor(() => expect(mockedSaveSetupOrganization).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1))
    expect(onDone).not.toHaveBeenCalled()
  })

  it('un éditeur vidé est persisté en chaîne vide, jamais en "<p></p>"', async () => {
    const user = userEvent.setup()
    mockedSaveSetupOrganization.mockResolvedValue(undefined)
    renderStep({ initialDraft: emptyDraft, initialSaved: emptySaved })

    await user.type(screen.getByTestId('org-name-input'), 'Club de padel')
    // Tiptap émet `<p></p>` quand l'utilisateur efface tout : la convention
    // « non configuré » du contrat organisation est la chaîne vide.
    fireEvent.change(screen.getByTestId('org-description-input'), {
      target: { value: '<p></p>' },
    })
    await user.click(screen.getByTestId('org-continue-btn'))

    await waitFor(() => {
      expect(mockedSaveSetupOrganization).toHaveBeenCalledWith({
        name: 'Club de padel',
        description: '',
      })
    })
  })

  // W2 — une instance dont la description a été personnalisée AVANT l'éditeur
  // riche porte du texte brut en base (migration 041 ne vide que le seed
  // d'origine). L'éditeur l'affiche normalisé et remonte le HTML canonique de
  // Tiptap dès le premier rendu : sans comparaison sur forme canonique, ce
  // simple aller-retour déclenche une écriture alors que rien n'a changé pour
  // l'utilisateur. Dette relevée en revue de l'« étape organisation ».
  it("une description seedée en texte brut, non modifiée, n'est pas réécrite au clic", async () => {
    const user = userEvent.setup()
    const { onDone } = renderStep({
      initialDraft: { ...emptyDraft, name: 'Club de padel', description: "L'asso & co" },
      initialSaved: { name: 'Club de padel', description: "L'asso & co" },
    })

    // Ce que le vrai éditeur remonte à l'hydratation : le même contenu, écrit
    // comme Tiptap l'écrit. L'utilisateur n'a rien touché.
    fireEvent.change(screen.getByTestId('org-description-input'), {
      target: { value: "<p>L'asso &amp; co</p>" },
    })
    await user.click(screen.getByTestId('org-continue-btn'))

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(mockedSaveSetupOrganization).not.toHaveBeenCalled()
  })

  it('une description réellement modifiée part bien à l\'enregistrement', async () => {
    const user = userEvent.setup()
    mockedSaveSetupOrganization.mockResolvedValue(undefined)
    renderStep({
      initialDraft: { ...emptyDraft, name: 'Club de padel', description: "L'asso & co" },
      initialSaved: { name: 'Club de padel', description: "L'asso & co" },
    })

    fireEvent.change(screen.getByTestId('org-description-input'), {
      target: { value: "<p>L'asso &amp; co, section padel</p>" },
    })
    await user.click(screen.getByTestId('org-continue-btn'))

    await waitFor(() => {
      expect(mockedSaveSetupOrganization).toHaveBeenCalledWith({
        name: 'Club de padel',
        description: "<p>L'asso &amp; co, section padel</p>",
      })
    })
  })

  it("la sélection d'un fichier logo appelle uploadSetupOrganizationLogo et affiche l'aperçu", async () => {
    const user = userEvent.setup()
    mockedUploadSetupOrganizationLogo.mockResolvedValue({ logo: 'https://cdn.example/new-logo.png' })
    renderStep()

    const file = new File(['fake-image'], 'logo.png', { type: 'image/png' })
    await user.upload(screen.getByTestId('org-logo-input'), file)

    await waitFor(() => {
      expect(mockedUploadSetupOrganizationLogo).toHaveBeenCalledWith(file)
    })
    await waitFor(() => {
      expect(screen.getByTestId('org-logo-preview')).toHaveAttribute(
        'src',
        'https://cdn.example/new-logo.png',
      )
    })
  })

  it('"Supprimer" le logo appelle deleteSetupOrganizationLogo et retire l\'aperçu', async () => {
    const user = userEvent.setup()
    mockedDeleteSetupOrganizationLogo.mockResolvedValue(undefined)
    renderStep({
      initialDraft: { ...emptyDraft, logo: 'https://cdn.example/logo.png' },
      initialSaved: null,
    })

    expect(screen.getByTestId('org-logo-preview')).toBeInTheDocument()

    await user.click(screen.getByTestId('org-logo-remove-btn'))

    await waitFor(() => expect(mockedDeleteSetupOrganizationLogo).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('org-logo-preview')).not.toBeInTheDocument())
  })

  describe('fuseau horaire (FR80)', () => {
    const chooseTimezone = async (user: ReturnType<typeof userEvent.setup>, label: string) => {
      await user.click(screen.getByRole('combobox', { name: 'Fuseau horaire' }))
      await user.click(await screen.findByRole('option', { name: label }))
    }

    it('affiche le fuseau du brouillon « identifiant — UTC±h » ; un autre choix part par PUT setup et est adopté sans rechargement', async () => {
      const user = userEvent.setup()
      mockedSaveOrganizationTimezone.mockResolvedValue('America/Toronto')
      const { onDone, onTimezoneSavedSpy } = renderStep({ initialSaved: emptySaved })

      expect(screen.getByRole('combobox', { name: 'Fuseau horaire' })).toHaveTextContent('Europe/Paris — UTC+1')
      await chooseTimezone(user, 'America/Toronto — UTC\u22125')
      expect(screen.getByRole('combobox', { name: 'Fuseau horaire' })).toHaveTextContent(
        'America/Toronto — UTC\u22125',
      )
      await user.click(screen.getByTestId('org-continue-btn'))

      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
      expect(mockedSaveOrganizationTimezone).toHaveBeenCalledWith('America/Toronto', 'setup')
      expect(onTimezoneSavedSpy).toHaveBeenCalledWith('America/Toronto')
      expect(getOrgTimezone()).toBe('America/Toronto')
      // L'identité, inchangée, n'est pas réécrite.
      expect(mockedSaveSetupOrganization).not.toHaveBeenCalled()
    })

    it("fuseau égal à celui en vigueur : « Continuer » n'écrit rien", async () => {
      const user = userEvent.setup()
      const { onDone } = renderStep({ initialSaved: emptySaved, savedTimezone: 'Europe/Paris' })

      await user.click(screen.getByTestId('org-continue-btn'))

      expect(onDone).toHaveBeenCalledTimes(1)
      expect(mockedSaveOrganizationTimezone).not.toHaveBeenCalled()
    })

    it("refus 400 étiqueté : message du serveur sous le champ, sans toast, l'étape reste affichée", async () => {
      const user = userEvent.setup()
      mockedSaveOrganizationTimezone.mockRejectedValue(refusedTimezoneError())
      const { onDone } = renderStep({ initialSaved: emptySaved })

      await chooseTimezone(user, 'UTC — UTC+0')
      await user.click(screen.getByTestId('org-continue-btn'))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(
        "Ce fuseau horaire n'est pas proposé par TimePick : le fuseau actuel est conservé. Choisissez-en un dans la liste.",
      )
      const combobox = screen.getByRole('combobox', { name: 'Fuseau horaire' })
      expect(combobox).toHaveAttribute('aria-invalid', 'true')
      expect(combobox.getAttribute('aria-describedby')).toContain(alert.id)
      expect(mockToastError).not.toHaveBeenCalled()
      expect(onDone).not.toHaveBeenCalled()
      expect(getOrgTimezone()).toBe('Europe/Paris')
    })

    it('échec réseau : toast R14, pas de message sous le champ', async () => {
      const user = userEvent.setup()
      mockedSaveOrganizationTimezone.mockRejectedValue(new AxiosError('Network Error', 'ERR_NETWORK'))
      const { onDone } = renderStep({ initialSaved: emptySaved })

      await chooseTimezone(user, 'UTC — UTC+0')
      await user.click(screen.getByTestId('org-continue-btn'))

      await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(onDone).not.toHaveBeenCalled()
    })

    it("identité et fuseau changés, identité refusée : aucun fuseau écrit, l'étape reste", async () => {
      const user = userEvent.setup()
      mockedSaveSetupOrganization.mockRejectedValue(new Error('boom'))
      const { onDone, onSavedSpy } = renderStep({ initialSaved: emptySaved })

      await user.type(screen.getByTestId('org-name-input'), 'Club de padel')
      await chooseTimezone(user, 'UTC — UTC+0')
      await user.click(screen.getByTestId('org-continue-btn'))

      await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1))
      expect(mockedSaveOrganizationTimezone).not.toHaveBeenCalled()
      expect(onSavedSpy).not.toHaveBeenCalled()
      expect(onDone).not.toHaveBeenCalled()
    })

    it("identité enregistrée puis fuseau refusé : l'identité n'est pas réécrite au nouvel essai", async () => {
      const user = userEvent.setup()
      mockedSaveSetupOrganization.mockResolvedValue(undefined)
      mockedSaveOrganizationTimezone.mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'))
      mockedSaveOrganizationTimezone.mockResolvedValueOnce('UTC')
      const { onDone, onSavedSpy } = renderStep({ initialSaved: emptySaved })

      await user.type(screen.getByTestId('org-name-input'), 'Club de padel')
      await chooseTimezone(user, 'UTC — UTC+0')
      await user.click(screen.getByTestId('org-continue-btn'))

      await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1))
      expect(onSavedSpy).toHaveBeenCalledWith({ name: 'Club de padel', description: '' })
      expect(onDone).not.toHaveBeenCalled()

      await user.click(screen.getByTestId('org-continue-btn'))

      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
      expect(mockedSaveSetupOrganization).toHaveBeenCalledTimes(1)
      expect(mockedSaveOrganizationTimezone).toHaveBeenCalledTimes(2)
    })

    it('fuseau accepté par le serveur mais inconnu du navigateur : enregistré, sans annonce d’échec', async () => {
      const user = userEvent.setup()
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      mockedSaveOrganizationTimezone.mockResolvedValue('Mars/Olympus')
      const { onDone, onTimezoneSavedSpy } = renderStep({
        initialSaved: emptySaved,
        timezones: [...TIMEZONES, { id: 'Mars/Olympus', utcOffset: '+00:00' }],
      })

      await chooseTimezone(user, 'Mars/Olympus — UTC+0')
      await user.click(screen.getByTestId('org-continue-btn'))

      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
      expect(onTimezoneSavedSpy).toHaveBeenCalledWith('Mars/Olympus')
      expect(mockToastError).not.toHaveBeenCalled()
      expect(getOrgTimezone()).toBe('Europe/Paris')
      expect(consoleError).toHaveBeenCalled()
      consoleError.mockRestore()
    })

    it("liste en échec : motif affiché, sélecteur désactivé, « Continuer » n'écrit aucun fuseau", async () => {
      const user = userEvent.setup()
      const { onDone } = renderStep({
        initialDraft: { ...emptyDraft, timezone: null },
        initialSaved: emptySaved,
        timezones: null,
        timezonesLoadFailed: true,
      })

      expect(within(screen.getByTestId('org-timezones-error')).getByText(/laissera le fuseau sur Europe\/Paris/)).toBeInTheDocument()
      expect(screen.getByRole('combobox', { name: 'Fuseau horaire' })).toBeDisabled()
      await user.click(screen.getByTestId('org-continue-btn'))

      expect(onDone).toHaveBeenCalledTimes(1)
      expect(mockedSaveOrganizationTimezone).not.toHaveBeenCalled()
    })

    it('liste en cours de chargement : « Continuer » attend', () => {
      renderStep({ initialDraft: { ...emptyDraft, timezone: null }, initialSaved: emptySaved, timezones: null })

      expect(screen.getByTestId('org-continue-btn')).toBeDisabled()
    })
  })
})
