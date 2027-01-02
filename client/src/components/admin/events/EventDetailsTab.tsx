import { useState, useEffect, useCallback, useRef, forwardRef, useImperativeHandle } from 'react'
import { Copy, Check, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RichTextEditor } from '@/components/ui/rich-text-editor'
import { Label } from '@/components/ui/label'
import { DateTimePicker } from '@/components/ui/date-time-picker'
import { orgDayTimeOf, orgHoursMention, orgInstantOf, orgToday, type OrgDayTime } from '@/lib/orgTime'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { ToggleSwitch } from '@/components/admin/ToggleSwitch'
import { useUpdateEvent, type Event, getEventPublicUrl } from '@/hooks/useEvents'
import type { UseUpdateEventOptions } from '@/hooks/useEvents'
import { isRichTextEmpty, normalizeStoredDescription } from '@/lib/richText'
import { noPasswordManager } from '@/lib/passwordManagers'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { HourTypeField } from '@/components/hours/HourTypeField'
import { useHourTypes } from '@/hooks/useHourTypes'
import { useFetchReclassification } from '@/hooks/useHours'
import { reclassificationMessage } from '@/lib/hourTypes'

/**
 * Props pour EventDetailsTab
 */
interface EventDetailsTabProps {
  /** Données de l'événement à modifier */
  event: Event
  /** Callback appelé après sauvegarde réussie */
  onSaved?: () => void
  /** Callback appelé quand l'état dirty change (pour protection hasUnsavedChanges) */
  onDirtyChange?: (isDirty: boolean) => void
  /** Callback appelé quand le nom change dans le formulaire (pour validation temps réel) */
  onNameChange?: (name: string) => void
}

/**
 * Interface pour les méthodes exposées via ref
 * Story 18.6: Permet au parent de déclencher la sauvegarde et l'annulation
 */
export interface EventDetailsTabRef {
  /** Sauvegarde les modifications, retourne true si succès */
  save: () => Promise<boolean>
  /** Annule les modifications (réinitialise le formulaire) */
  cancel: () => void
  /** Retourne true si le formulaire a des modifications non sauvegardées */
  isDirty: () => boolean
}

/**
 * Longueurs maximales des champs
 * Exporté pour permettre aux tests de vérifier la cohérence
 */
export const FIELD_MAX_LENGTHS = {
  NAME: 200,
  DESCRIPTION: 5000
} as const

/**
 * Initialise les données du formulaire avec trim uniforme
 * @param event - L'événement source contenant les données à initialiser
 * @returns Les données du formulaire initialisées avec les valeurs trimées
 */
function initializeFormData(event: Event): EventFormData {
  return {
    name: event.name.trim(),
    description: normalizeStoredDescription(event.description),
    // Jour + heure de l'organisation (AD-6) ; non touché, il n'est pas renvoyé.
    opensAt: event.opensAt ? orgDayTimeOf(event.opensAt) : null,
    hourTypeId: event.hourTypeId
  }
}

/** Même date d'ouverture saisie (ou toutes deux absentes). */
function sameOpensAt(a: OrgDayTime | null, b: OrgDayTime | null): boolean {
  return a === null || b === null ? a === b : a.day === b.day && a.time === b.time
}

/**
 * Données du formulaire pour l'édition d'un événement
 * Note: isPublished est géré hors de ce formulaire (EventEditActions en édition / EventCreateBanner en création), pas par ce formulaire
 */
interface EventFormData {
  name: string
  description: string
  opensAt: OrgDayTime | null  // Single source of truth - null means OFF, value means ON
  hourTypeId: string
}

/** Corps envoyé : champs non touchés (date d'ouverture, type) omis. */
interface EventUpdateData {
  name: string
  description: string | null
  opensAt?: string | null
  hourTypeId?: string
}

/**
 * EventDetailsTab Component
 *
 * Onglet Détails de la page d'édition d'un événement.
 * Formulaire avec champs : Nom, Description, Date ouverture
 *
 * Story 18.6: Boutons supprimés (gérés par EventFormPage footer)
 * Story 18.6: Sauvegarde et annulation exposées via ref
 *
 * Note: Le champ État (isPublished) a été déplacé hors de ce formulaire — EventEditActions (édition) / EventCreateBanner (création) (Story 18.1)
 *
 * @see Story 11.2: Onglet Détails - Formulaire Événement
 * @see Story 18.1: Extraction Publication Transversale
 */
export const EventDetailsTab = forwardRef<EventDetailsTabRef, EventDetailsTabProps>(
  function EventDetailsTab({ event, onSaved, onDirtyChange, onNameChange }: EventDetailsTabProps, ref) {
    // Clé unique basée sur l'identité de l'event (id + updatedAt) pour détecter les remplacements d'objet
    // Utiliser updatedAt garantit que le useEffect se déclenche après chaque mise à jour via mutation
    const eventKey = `${event.id}-${event.updatedAt}`

    // État local du formulaire (trim les valeurs pour éviter les bugs de comparaison)
    const [formData, setFormData] = useState<EventFormData>(() => initializeFormData(event))

    // État original pour détecter les modifications et réinitialiser
    const [originalData, setOriginalData] = useState<EventFormData>(() => initializeFormData(event))

    // État pour le feedback visuel lors de la copie du lien
    const [copiedToClipboard, setCopiedToClipboard] = useState(false)

    // Erreur de validation locale sur le champ nom (E1 — inline, pas de toast : R7).
    const [nameError, setNameError] = useState<string | null>(null)

    // Derived state: toggle is ON when opensAt has a value
    const isScheduled = !!formData.opensAt
    const opensAtChanged = !sameOpensAt(formData.opensAt, originalData.opensAt)
    // Seule conversion de la saisie (AD-6), et seulement si le champ a été touché :
    // non touché, l'instant d'origine n'est ni reconverti ni renvoyé.
    const opensAtResult =
      opensAtChanged && formData.opensAt ? orgInstantOf(formData.opensAt.day, formData.opensAt.time) : null
    const opensAtError = opensAtResult && !opensAtResult.ok ? opensAtResult.message : null
    // Mention FR86 rattachée au champ, après son message éventuel.
    const hoursNoteId = orgHoursMention() === null ? null : 'opensAt-hours-note'

    // Détecte si le formulaire a des modifications non sauvegardées.
    // Note: isPublished n'est pas inclus car géré hors de ce formulaire (EventEditActions en édition / EventCreateBanner en création).
    const isDirtyState =
      formData.name !== originalData.name ||
      formData.description !== originalData.description ||
      opensAtChanged ||
      formData.hourTypeId !== originalData.hourTypeId

    const { data: hourTypes = [] } = useHourTypes()
    const fetchReclassification = useFetchReclassification()
    // Changement de type qui reclasse des heures réalisées : enregistrement en
    // attente de confirmation (FR91), avec l'annonce chiffrée.
    const [pendingTypeChange, setPendingTypeChange] = useState<{ data: EventUpdateData; message: string } | null>(null)
    const checkingHoursRef = useRef(false)

    // Clé serveur (`id-updatedAt`) attendue de NOTRE sauvegarde, posée par handleSave
    // une fois la mutation résolue. Un échec n'en pose aucune, un refetch tiers en
    // porte une autre : la version serveur n'est jamais adoptée à tort.
    const savedKeyRef = useRef<string | null>(null)

    // Resync du formulaire quand l'identité de l'event change (ex: après sauvegarde réussie).
    // Ajustement pendant le rendu (pattern React) plutôt qu'un setState dans un effet : React
    // relance le rendu avec les nouvelles valeurs, sans double affichage. eventKey (id+updatedAt)
    // détecte le remplacement de l'objet event après mutation.
    // Garde : n'adopter la version serveur que si c'est exactement celle de notre
    // sauvegarde, ou si le formulaire est vierge (sinon un `updatedAt` tiers
    // écraserait une saisie en cours).
    const [prevEventKey, setPrevEventKey] = useState(eventKey)
    if (eventKey !== prevEventKey) {
      setPrevEventKey(eventKey)
      if (eventKey === savedKeyRef.current || !isDirtyState) {
        const newData = initializeFormData(event)
        setFormData(newData)
        setOriginalData(newData)
      }
    }

    // Notifier le parent du nom courant (onNameChange = setState parent → doit rester hors
    // du rendu, donc dans un effet ; déclenché au montage et à chaque changement d'event).
    useEffect(() => {
      onNameChange?.(initializeFormData(event).name)
      // eslint-disable-next-line react-hooks/exhaustive-deps -- `event` volontairement omis : eventKey (id+updatedAt) est le détecteur de remplacement de l'event ; ajouter `event` re-déclencherait onNameChange à chaque rendu (identité d'objet instable).
    }, [eventKey, onNameChange])

    // Options pour useUpdateEvent avec callbacks après succès/erreur
    const updateEventOptions: UseUpdateEventOptions = {
      onSuccess: (_updatedEvent) => {
        // onDirtyChange(false) sera appelé automatiquement quand l'event sera rechargé :
        // 1. L'invalidation du cache déclenche useEventDetails dans EventFormPage
        // 2. EventFormPage rerender avec le nouvel event (updatedAt différent)
        // 3. Le useEffect avec eventKey met à jour originalData = formData
        // 4. isDirty devient false, ce qui déclenche le useEffect onDirtyChange
        onSaved?.()
      },
      onError: () => {
        // En cas d'erreur, les modifications sont conservées dans le formulaire (comportement par défaut)
        // Le toast d'erreur est déjà affiché par le hook useUpdateEvent
      }
    }

    const { updateEvent, isUpdating } = useUpdateEvent(updateEventOptions)

    // Notifier le parent des changements d'état dirty
    useEffect(() => {
      onDirtyChange?.(isDirtyState)
    }, [isDirtyState, onDirtyChange])

    /**
     * Mise à jour d'un champ du formulaire
     */
    const handleChange = useCallback((field: 'name' | 'description', value: string) => {
      // Masquer l'erreur de validation locale dès que l'utilisateur retouche le nom (E1).
      if (field === 'name' && nameError) {
        setNameError(null)
      }
      setFormData(prev => ({ ...prev, [field]: value }))
      // Notifier le parent quand le nom change (pour validation temps réel du bouton Créer)
      if (field === 'name') {
        onNameChange?.(value)
      }
    }, [onNameChange, nameError])

    /**
     * Handler pour le toggle de programmation d'ouverture
     */
    const handleScheduledToggle = useCallback((checked: boolean) => {
      setFormData(prev => ({
        ...prev,
        // Défaut : maintenant, jour et heure de l'organisation.
        opensAt: checked ? (prev.opensAt || orgDayTimeOf(Date.now())) : null
      }))
    }, [])

    /**
     * Handler pour copier l'URL publique de l'événement
     */
    const handleCopyUrl = useCallback(async () => {
      try {
        const publicUrl = getEventPublicUrl(event.id)
        await navigator.clipboard.writeText(publicUrl)
        setCopiedToClipboard(true)
        // Reset the "copied" state after 2 seconds
        setTimeout(() => setCopiedToClipboard(false), 2000)
      } catch {
        // Fallback for older browsers or if clipboard API fails
        const publicUrl = getEventPublicUrl(event.id)
        const textArea = document.createElement('textarea')
        textArea.value = publicUrl
        textArea.style.position = 'fixed'
        textArea.style.left = '-999999px'
        document.body.appendChild(textArea)
        textArea.focus()
        textArea.select()
        try {
          document.execCommand('copy')
          setCopiedToClipboard(true)
          setTimeout(() => setCopiedToClipboard(false), 2000)
        } catch {
          toast.error('Impossible de copier le lien')
        }
        document.body.removeChild(textArea)
      }
    }, [event.id])

    /** Envoie la mise à jour ; `false` en cas d'échec (le hook a déjà toasté). */
    const persist = useCallback(async (updateData: EventUpdateData): Promise<boolean> => {
      try {
        const saved = await updateEvent(event.id, updateData)
        savedKeyRef.current = `${saved.id}-${saved.updatedAt}`

        // IMPORTANT: Ne PAS mettre à jour originalData ici
        // Laisser le useEffect avec eventKey gérer la mise à jour quand l'event sera rechargé
        // Cela évite une race condition où originalData est mis à jour avant le rechargement

        // Note: onSaved() sera appelé automatiquement par le callback onSuccess
        // quand la mutation réussira et que l'event sera rechargé depuis l'API
        return true
      } catch (error) {
        console.error('[EventDetailsTab] Save failed:', error)
        return false
      }
    }, [event.id, updateEvent])

    /**
     * Handler Sauvegarder : envoyer les modifications via mutation
     * Story 18.6: Exposé via ref pour être appelé depuis le footer de EventFormPage
     * Note: onSaved() sera appelé via le callback onSuccess de useUpdateEvent,
     * une fois la mutation réussie et le cache invalidé.
     * Note: isPublished est géré hors de ce formulaire (EventEditActions en édition / EventCreateBanner en création), pas par ce formulaire.
     */
    const handleSave = useCallback(async (): Promise<boolean> => {
      if (!formData.name.trim()) {
        setNameError('Le nom de l\'événement est obligatoire')
        return false
      }

      // Heure d'ouverture inexistante : déjà affichée sous le champ, rien n'est envoyé.
      if (opensAtResult && !opensAtResult.ok) {
        return false
      }

      // Construire l'objet de données - n'inclure opensAt que s'il a changé
      const updateData: EventUpdateData = {
        name: formData.name.trim(),
        description: isRichTextEmpty(formData.description) ? null : formData.description,
      }

      // N'envoyer opensAt que s'il a changé : un champ non touché garde son
      // instant d'origine côté serveur, sans reconversion.
      if (opensAtChanged) {
        updateData.opensAt = opensAtResult?.ok ? opensAtResult.instant : null
      }

      // Type changé : s'il reclasse des heures réalisées, confirmation chiffrée
      // avant d'enregistrer ; sinon, enregistrement direct.
      if (formData.hourTypeId !== originalData.hourTypeId) {
        // Double clic pendant la vérification : une seule lecture, un seul enregistrement.
        if (checkingHoursRef.current) return false
        checkingHoursRef.current = true
        updateData.hourTypeId = formData.hourTypeId
        let minutes: number
        try {
          minutes = (
            await fetchReclassification({ eventId: event.id }).finally(() => {
              checkingHoursRef.current = false
            })
          ).minutes
        } catch (error) {
          toast.error(
            userFacingErrorMessage(
              error,
              "La vérification des heures concernées a échoué. Rien n'a été enregistré, vos modifications sont toujours à l'écran : réessayez."
            )
          )
          return false
        }
        if (minutes > 0) {
          const nameOf = (id: string) => hourTypes.find((type) => type.id === id)?.name ?? 'un type supprimé'
          setPendingTypeChange({
            data: updateData,
            message: reclassificationMessage(minutes, nameOf(originalData.hourTypeId), nameOf(formData.hourTypeId)),
          })
          return false
        }
      }

      return persist(updateData)
    }, [event.id, formData, originalData.hourTypeId, opensAtChanged, opensAtResult, fetchReclassification, hourTypes, persist])

    /**
     * Handler Annuler : réinitialiser le formulaire aux valeurs originales
     * Story 18.6: Exposé via ref pour être appelé depuis le footer de EventFormPage
     */
    const handleCancel = useCallback(() => {
      setFormData(originalData)
      setPendingTypeChange(null)
      setNameError(null)
      onDirtyChange?.(false)
    }, [originalData, onDirtyChange])

    // Expose les méthodes via ref
    useImperativeHandle(ref, () => ({
      save: handleSave,
      cancel: handleCancel,
      isDirty: () => isDirtyState
    }), [handleSave, handleCancel, isDirtyState])

    return (
      <div className="space-y-6">
        {/* Champ Nom */}
        <div className="space-y-2 mb-4">
          <Label htmlFor="name">
            Nom de l&apos;événement <span className="text-red-500">*</span>
          </Label>
          <Input
            id="name"
            {...noPasswordManager}
            aria-describedby={nameError ? 'name-error name-counter' : 'name-counter'}
            aria-invalid={nameError !== null}
            value={formData.name}
            onChange={(e) => handleChange('name', e.target.value)}
            placeholder="Ex: Fête de l&apos;école 2026"
            maxLength={FIELD_MAX_LENGTHS.NAME}
            disabled={isUpdating}
            required
            className={nameError ? 'border-destructive focus-visible:ring-destructive' : undefined}
          />
          {/* E1 — erreur rattachée à ce champ : inline, pas un toast (R7). */}
          {nameError && (
            <p id="name-error" className="text-xs text-destructive" role="alert">
              {nameError}
            </p>
          )}
          <p id="name-counter" className="text-xs text-muted-foreground">
            {formData.name.length}/{FIELD_MAX_LENGTHS.NAME} caractères
          </p>
        </div>

        {/* Champ Description */}
        <div className="space-y-2 mb-4">
          <Label htmlFor="description" id="description-label">Description</Label>
          <RichTextEditor
            id="description"
            aria-labelledby="description-label"
            value={formData.description}
            onChange={(html) => handleChange('description', isRichTextEmpty(html) ? '' : html)}
            placeholder="Décrivez votre événement..."
            maxLength={FIELD_MAX_LENGTHS.DESCRIPTION}
            disabled={isUpdating}
            resizable
          />
        </div>

        <div className="mb-4">
          <HourTypeField
            idPrefix="event-edit"
            types={hourTypes}
            value={formData.hourTypeId}
            onChange={(next) => {
              if (next !== null) setFormData((prev) => ({ ...prev, hourTypeId: next }))
            }}
            disabled={isUpdating}
          />
        </div>

        {/* Champ Date ouverture des inscriptions */}
        <div className="space-y-3 mb-4">
          <div className="flex items-center justify-between gap-3">
            {/* Mention FR86 à côté du libellé, hors du <Label> (R6). */}
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <Label htmlFor="opensAt" className="cursor-pointer">
                Date d&apos;ouverture des inscriptions
              </Label>
              <OrgHoursNote id="opensAt-hours-note" />
            </div>
            <ToggleSwitch
              id="isScheduled"
              checked={isScheduled}
              onCheckedChange={handleScheduledToggle}
              disabled={isUpdating}
            />
          </div>

          <div className="space-y-1">
            <DateTimePicker
              id="opensAt"
              value={formData.opensAt}
              onChange={(value) => setFormData(prev => ({ ...prev, opensAt: value }))}
              minDate={orgToday()}
              disabled={isUpdating || !isScheduled}
              className={opensAtError ? 'w-full border-destructive focus-visible:ring-destructive' : 'w-full'}
              aria-label="Date et heure d'ouverture des inscriptions"
              aria-invalid={!!opensAtError || undefined}
              aria-describedby={[opensAtError && 'opensAt-error', hoursNoteId].filter(Boolean).join(' ') || undefined}
              data-testid="opensAt-input"
            />
            {/* E1 — heure inexistante (passage à l'heure d'été) : rien n'est envoyé. */}
            {opensAtError && (
              <p id="opensAt-error" className="text-xs text-destructive" role="alert">
                {opensAtError}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {isScheduled
                ? 'Les inscriptions ouvriront à cette date et heure'
                : 'Activez le toggle pour programmer l\'ouverture des inscriptions'}
            </p>
          </div>
        </div>

        {/* Champ URL publique */}
        <div className="space-y-2 mb-4">
          <Label htmlFor="publicUrl">Lien de l&apos;événement</Label>
          <div className="flex gap-2">
            <Input
              id="publicUrl"
              {...noPasswordManager}
              value={getEventPublicUrl(event.id)}
              readOnly
              className="bg-muted text-muted-foreground cursor-text select-all"
              aria-describedby="copy-hint"
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={handleCopyUrl}
              aria-label="Copier le lien"
              title="Copier le lien"
            >
              {copiedToClipboard ? (
                <Check className="h-4 w-4 text-green-600" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </Button>
            <Button
              asChild
              variant="outline"
              size="icon"
              aria-label="Ouvrir le lien dans un nouvel onglet"
              title="Ouvrir le lien dans un nouvel onglet"
            >
              <a
                href={getEventPublicUrl(event.id)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </Button>
          </div>
          <p id="copy-hint" className="text-xs text-muted-foreground">
            {copiedToClipboard
              ? 'Lien copié !'
              : 'Partagez ce lien avec les participants pour leur permettre de réserver des créneaux.'}
          </p>
        </div>

        {/* Story 18.6: Boutons supprimés - gérés par EventFormPage footer */}

        <AlertDialog open={pendingTypeChange !== null} onOpenChange={(open) => { if (!open && !isUpdating) setPendingTypeChange(null) }}>
          <AlertDialogContent className="sm:max-w-md">
            <AlertDialogHeader>
              <AlertDialogTitle>Changer le type de cet événement ?</AlertDialogTitle>
              <AlertDialogDescription>{pendingTypeChange?.message}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isUpdating}>Retour</AlertDialogCancel>
              <Button
                onClick={async () => {
                  if (!pendingTypeChange) return
                  const saved = await persist(pendingTypeChange.data)
                  if (saved) setPendingTypeChange(null)
                }}
                disabled={isUpdating}
              >
                Changer le type
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    )
  }
)
