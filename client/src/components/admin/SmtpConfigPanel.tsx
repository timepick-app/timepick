import { useState, useEffect, useCallback } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Banner, BannerDescription } from '@/components/ui/banner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import {
  useSmtpSettings,
  useSaveSmtpSettings,
  useTestSmtpConnection,
  useClearSmtpSettings,
  useAdminHealth,
  useEmailProvidersCatalog,
} from '@/hooks/useSmtpSettings'
import type { EmailProvider, EmailSettingsPayload, SmtpSettings, SmtpSettingsPayload, ProviderMeta } from '@/services/settings.service'
import { SmtpFields, validateProviderCredentials } from '@/components/smtp/SmtpFields'
import type { SmtpFieldsValues } from '@/components/smtp/SmtpFields'
import { EMAIL_RE } from '@/lib/email'
import { useBrandName } from '@/hooks/useBrandName'

/** Sentinel value returned by the API when a password exists */
const DEFAULT_PORT = 587
const SMTP_PROVIDER = 'smtp' as const

type FormValues = SmtpFieldsValues

const initialFormValues: FormValues = {
  emailProvider: SMTP_PROVIDER,
  credentials: {},
  smtpHost: '',
  smtpPort: String(DEFAULT_PORT),
  smtpSecure: false,
  smtpUser: '',
  smtpPassword: '',
  smtpFromName: '',
  smtpFromEmail: '',
}

/** Deux Records de credentials sont équivalents s'ils ont le même jeu de clés
 *  et les mêmes valeurs (utilisé pour le calcul de `isDirty`). */
const credentialsEqual = (a: Record<string, string> | undefined, b: Record<string, string> | undefined): boolean => {
  const aKeys = Object.keys(a ?? {})
  const bKeys = Object.keys(b ?? {})
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every(k => (a ?? {})[k] === (b ?? {})[k])
}

/**
 * Convertit les réglages serveur en valeurs de formulaire — normalisation
 * unique (`|| ''` / `?? false` / port par défaut) partagée par la resync,
 * `isDirty` et `handleReset`, qui doivent rester des miroirs exacts les uns
 * des autres (avant : trois copies indépendantes du même littéral).
 */
const toFormValues = (settings: SmtpSettings): FormValues => ({
  emailProvider: settings.emailProvider || SMTP_PROVIDER,
  credentials: settings.credentials ?? {},
  smtpHost: settings.smtpHost || '',
  smtpPort: settings.smtpPort || String(DEFAULT_PORT),
  smtpSecure: settings.smtpSecure ?? false,
  smtpUser: settings.smtpUser || '',
  smtpPassword: settings.smtpPassword || '',
  smtpFromName: settings.smtpFromName || '',
  smtpFromEmail: settings.smtpFromEmail || '',
})

/** Deux FormValues sont équivalentes si chaque champ simple est strictement
 *  égal et si `credentials` l'est au sens de `credentialsEqual`. */
const formValuesEqual = (a: FormValues, b: FormValues): boolean =>
     a.emailProvider === b.emailProvider
  && credentialsEqual(a.credentials, b.credentials)
  && a.smtpHost === b.smtpHost
  && a.smtpPort === b.smtpPort
  && a.smtpSecure === b.smtpSecure
  && a.smtpUser === b.smtpUser
  && a.smtpPassword === b.smtpPassword
  && a.smtpFromName === b.smtpFromName
  && a.smtpFromEmail === b.smtpFromEmail

/**
 * Validate SMTP / fournisseur HTTP form values.
 * Returns an object with field names as keys and error messages as values.
 * Empty object means no errors.
 */
const validateSmtpForm = (
  values: FormValues,
  catalog: ProviderMeta[],
  storedProvider: EmailProvider | undefined,
  storedCredentials: Record<string, string> | undefined,
): Record<string, string> => {
  const errors: Record<string, string> = {}

  if (values.emailProvider === SMTP_PROVIDER) {
    // smtpHost is optional — blank = disable SMTP (triggers DELETE via handleSave)
    // Only validate port format when host is set
    const port = Number(values.smtpPort)
    if (values.smtpHost && (!values.smtpPort || isNaN(port) || port < 1 || port > 65535)) {
      errors.smtpPort = 'Le port doit être entre 1 et 65535'
    }
    // smtpFromEmail requis UNIQUEMENT quand un hôte est renseigné — un hôte
    // vide signifie « effacer la configuration » (cf. handleSave) et ne doit
    // jamais être bloqué. Aligné sur le serveur (checkSmtpFromEmailRequired,
    // settings.validator.ts) et sur le chemin HTTP juste en dessous
    // (validateProviderCredentials), qui exige déjà ce champ.
    if (values.smtpHost && !values.smtpFromEmail) {
      errors.smtpFromEmail = "L'e-mail de l'expéditeur est requis lorsqu'un serveur SMTP est configuré"
    }
  } else {
    Object.assign(errors, validateProviderCredentials(values, catalog, storedProvider, storedCredentials))
  }

  if (values.smtpFromEmail && !EMAIL_RE.test(values.smtpFromEmail)) {
    errors.smtpFromEmail = "Format d'e-mail invalide"
  }

  return errors
}

/**
 * SMTP status badge — 4 états, générique quel que soit le fournisseur :
 *   non configuré      → "Non configuré"
 *   configuré + loading → "Vérification…"
 *   configuré + healthy → "Opérationnel"
 *   configuré + unhealthy → "Non joignable"
 *   UI timeout          → "Statut inconnu"
 */
interface SmtpStatusBadgeProps {
  provider: EmailProvider
  smtpHost: string | undefined
  credentials: Record<string, string> | undefined
  healthy: boolean | null | undefined
  healthLoading: boolean
  smtpTimeout: boolean
}

const SmtpStatusBadge = ({ provider, smtpHost, credentials, healthy, healthLoading, smtpTimeout }: SmtpStatusBadgeProps) => {
  const configured = provider === SMTP_PROVIDER ? !!smtpHost : Object.values(credentials ?? {}).some(Boolean)
  if (!configured) return <Badge variant="default">Non configuré</Badge>
  if (smtpTimeout) return <Badge variant="default">Statut inconnu</Badge>
  if (healthLoading) return <Badge variant="default">Vérification…</Badge>
  if (healthy === true) return <Badge variant="success">Opérationnel</Badge>
  if (healthy === false) return <Badge variant="destructive">Non joignable</Badge>
  return <Badge variant="default">Chargement…</Badge>
}

interface SmtpConfigPanelProps {
  className?: string
}

/**
 * SmtpConfigPanel — Admin panel for configuring SMTP email settings.
 *
 * Follows the PollingConfigPanel pattern:
 * - Local state for form values synced from API via useEffect
 * - Local validation before save
 * - React Query hooks for server state
 * - Toast notifications via Sonner
 *
 * @example
 * <SmtpConfigPanel />
 */
export const SmtpConfigPanel = ({ className }: SmtpConfigPanelProps) => {
  const { data: settings, isLoading, error } = useSmtpSettings()
  const { mutate: saveSettings, isPending: isSaving } = useSaveSmtpSettings()
  const { mutate: testConnection, isPending: isTesting } = useTestSmtpConnection()
  const { mutate: clearSettings, isPending: isClearing, error: clearError } = useClearSmtpSettings()
  const { data: healthData, isLoading: isHealthLoading, refetch: refetchHealth } = useAdminHealth()
  const { data: catalog = [], isLoading: isCatalogLoading } = useEmailProvidersCatalog()
  const brandName = useBrandName()

  const [formValues, setFormValues] = useState<FormValues>(initialFormValues)
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({})
  const [smtpTimeout, setSmtpTimeout] = useState(false)
  const [syncedSettings, setSyncedSettings] = useState<typeof settings>(undefined)

  const provider: EmailProvider = settings?.emailProvider ?? SMTP_PROVIDER
  const smtpHost = settings?.smtpHost
  const credentials = settings?.credentials
  const isConfigured = provider === SMTP_PROVIDER ? !!smtpHost : Object.values(credentials ?? {}).some(Boolean)
  const smtpHealthy = healthData?.services?.smtp?.healthy ?? null

  // Resync hors-effet : aligne le formulaire sur les réglages fetchés dès que
  // leur référence change (montage + après mutation), sans re-rendu en cascade.
  // Garde anti-écrasement : `refetchOnWindowFocus` (staleTime 5 min) peut ramener
  // un refetch d'arrière-plan au retour d'onglet ; si un autre admin a modifié la
  // configuration entre-temps, la référence change et une saisie en cours ne doit
  // PAS être écrasée. On adopte SSI le formulaire est vierge (jamais synchronisé,
  // ou identique au dernier instantané adopté), ou si le serveur confirme déjà ce
  // que le formulaire affiche (cas : c'est notre propre sauvegarde qui revient).
  if (settings && settings !== syncedSettings) {
    if (
      syncedSettings === undefined ||
      formValuesEqual(formValues, toFormValues(syncedSettings)) ||
      formValuesEqual(formValues, toFormValues(settings))
    ) {
      setSyncedSettings(settings)
      setFormValues(toFormValues(settings))
    }
  }

  // Drapeau « >15s » remis à zéro hors-effet dès que la vérification n'est plus
  // en cours, pour repartir proprement au prochain cycle de chargement.
  if (smtpTimeout && !(isHealthLoading && isConfigured)) {
    setSmtpTimeout(false)
  }

  // 15s UI timeout for "Vérification…" state — after that, show "Statut inconnu"
  useEffect(() => {
    if (isHealthLoading && isConfigured) {
      const timer = setTimeout(() => setSmtpTimeout(true), 15_000)
      return () => clearTimeout(timer)
    }
  }, [isHealthLoading, isConfigured])

  // Local validation
  const validate = useCallback(() => {
    const errors = validateSmtpForm(formValues, catalog, settings?.emailProvider, settings?.credentials)
    setValidationErrors(errors)
    return Object.keys(errors).length === 0
  }, [formValues, catalog, settings])

  // Build payload from form values (converts port string → number)
  const buildSmtpPayload = useCallback((): SmtpSettingsPayload => ({
    smtpHost: formValues.smtpHost.trim(),
    smtpPort: Number(formValues.smtpPort),
    smtpSecure: formValues.smtpSecure,
    smtpUser: formValues.smtpUser || undefined,
    smtpPassword: formValues.smtpPassword || undefined,
    smtpFromName: formValues.smtpFromName.trim(),
    smtpFromEmail: formValues.smtpFromEmail || undefined,
  }), [formValues])

  const buildProviderPayload = useCallback((): EmailSettingsPayload => ({
    provider: formValues.emailProvider,
    credentials: formValues.credentials,
    smtpFromName: formValues.smtpFromName.trim(),
    smtpFromEmail: formValues.smtpFromEmail || undefined,
  }), [formValues])

  // Save handler — smtp: empty host triggers DELETE (clear config), else PUT
  // with an explicit provider:'smtp'. HTTP: PUT with the provider payload.
  const handleSave = () => {
    if (!validate()) return

    if (formValues.emailProvider !== SMTP_PROVIDER) {
      saveSettings(buildProviderPayload(), { onSuccess: () => { void refetchHealth() } })
      return
    }

    if (!formValues.smtpHost.trim()) {
      clearSettings(undefined, { onSuccess: () => { void refetchHealth() } })
      return
    }

    saveSettings({ ...buildSmtpPayload(), provider: SMTP_PROVIDER }, { onSuccess: () => { void refetchHealth() } })
  }

  // Test connection handler
  const handleTestConnection = () => {
    if (!validate()) return

    testConnection(formValues.emailProvider !== SMTP_PROVIDER ? buildProviderPayload() : buildSmtpPayload())
  }

  // Reset handler : abandonne les modifications locales et adopte l'état
  // serveur courant. Fait aussi avancer l'instantané (sinon la garde de
  // resync ci-dessus ne verrait plus jamais ce formulaire comme « vierge »
  // face à un futur refetch d'arrière-plan tiers).
  const handleReset = () => {
    if (settings) {
      setFormValues(toFormValues(settings))
      setSyncedSettings(settings)
      setValidationErrors({})
    }
  }

  // Update a single field
  const updateField = <K extends keyof FormValues>(field: K, value: FormValues[K]) => {
    setFormValues(prev => ({ ...prev, [field]: value }))
    // Clear validation error for this field on change
    if (validationErrors[field]) {
      setValidationErrors(prev => {
        const next = { ...prev }
        delete next[field]
        return next
      })
    }
  }

  const isBusy = isLoading || isSaving || isTesting || isClearing
  const isDirty = settings != null && !formValuesEqual(formValues, toFormValues(settings))

  return (
    <Card className={className} data-testid="smtp-config-panel">
      <CardHeader>
        <CardTitle as="h2" className="flex items-center gap-3">
          <span>Configuration SMTP</span>
          <SmtpStatusBadge
            provider={provider}
            smtpHost={smtpHost}
            credentials={credentials}
            healthy={smtpHealthy}
            healthLoading={isHealthLoading}
            smtpTimeout={smtpTimeout}
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Loading error */}
        {error && (
          <Banner variant="destructive" role="alert">
            <BannerDescription>Erreur de chargement de la configuration. Veuillez réessayer.</BannerDescription>
          </Banner>
        )}

        {/* Health warning — email is configured but the server cannot reach it */}
        {isConfigured && smtpHealthy === false && (
          <Banner variant="warning" role="alert" data-testid="smtp-health-warning">
            <AlertTriangle className="h-4 w-4" />
            <BannerDescription>
              {provider === SMTP_PROVIDER
                ? 'Le serveur SMTP est configuré mais non joignable. Les e-mails ne seront pas envoyés.'
                : "Le fournisseur d'e-mail est configuré mais non joignable. Les e-mails ne seront pas envoyés."}
            </BannerDescription>
          </Banner>
        )}

        {/* 15s timeout warning — we couldn't verify SMTP health in a reasonable time */}
        {smtpTimeout && (
          <Banner variant="default" role="status">
            <AlertTriangle className="h-4 w-4" />
            <BannerDescription>Impossible de vérifier l&apos;état du serveur SMTP.</BannerDescription>
          </Banner>
        )}

        {/* Clear-settings failure */}
        {!!clearError && (
          <Banner variant="destructive" role="alert">
            <BannerDescription>La désactivation a échoué. Votre configuration reste active.</BannerDescription>
          </Banner>
        )}

        <SmtpFields
          fallbackFromName={brandName}
          values={formValues}
          onChange={updateField}
          errors={validationErrors}
          disabled={isBusy}
          catalog={catalog}
          catalogLoading={isCatalogLoading}
          storedProvider={settings?.emailProvider}
          storedCredentials={settings?.credentials}
        />

        {/* Action buttons */}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-4 border-t max-sm:[&>button]:flex-1">
          {isConfigured && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="destructive"
                  disabled={isBusy}
                  type="button"
                  data-testid="smtp-disable-btn"
                  className="sm:mr-auto"
                >
                  {isClearing ? 'Désactivation...' : provider === SMTP_PROVIDER ? 'Désactiver SMTP' : "Désactiver l'envoi d'e-mails"}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{provider === SMTP_PROVIDER ? 'Désactiver la configuration SMTP ?' : "Désactiver l'envoi d'e-mails ?"}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {provider === SMTP_PROVIDER
                      ? "La configuration SMTP sera supprimée. Les e-mails seront désactivés en production jusqu'à ce qu'une nouvelle configuration soit ajoutée. Cette action ne peut pas être annulée."
                      : "La configuration du fournisseur d'e-mail (identifiants compris) et les réglages SMTP seront supprimés. Les e-mails seront désactivés en production jusqu'à ce qu'une nouvelle configuration soit ajoutée. Cette action ne peut pas être annulée."}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Fermer</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() => clearSettings(undefined, { onSuccess: () => { void refetchHealth() } })}
                    data-testid="smtp-disable-confirm-btn"
                  >
                    Désactiver
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}

          <Button
            variant="outline"
            onClick={handleReset}
            disabled={isBusy || !isDirty}
            type="button"
            data-testid="smtp-reset-btn"
          >
            Réinitialiser
          </Button>

          <Button
            onClick={handleTestConnection}
            disabled={isBusy}
            variant="outline"
            data-testid="smtp-test-btn"
          >
            {isTesting ? 'Test en cours...' : 'Tester la connexion'}
          </Button>

          <Button
            onClick={handleSave}
            disabled={isBusy || !isDirty}
            data-testid="smtp-save-btn"
          >
            {isSaving ? 'Sauvegarde...' : 'Sauvegarder'}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
