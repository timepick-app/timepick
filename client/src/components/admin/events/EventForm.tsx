import { useState, useCallback, useImperativeHandle, forwardRef } from 'react'
import { Input } from '@/components/ui/input'
import { DateTimePicker } from '@/components/ui/date-time-picker'
import { orgDayTimeOf, orgHoursMention, orgInstantOf, orgToday, type OrgDayTime } from '@/lib/orgTime'
import { RichTextEditor } from '@/components/ui/rich-text-editor'
import { Label } from '@/components/ui/label'
import { ToggleSwitch } from '@/components/admin/ToggleSwitch'
import { FIELD_MAX_LENGTHS } from '@/components/admin/events/EventDetailsTab'
import { isRichTextEmpty } from '@/lib/richText'
import { noPasswordManager } from '@/lib/passwordManagers'
import { HourTypeField } from '@/components/hours/HourTypeField'
import { useHourTypes } from '@/hooks/useHourTypes'
import { hasSeveralHourTypes } from '@/lib/hourTypes'

/**
 * Props pour EventForm
 *
 * Story 18.6: Interface simplifiée - boutons gérés par le parent (EventFormPage)
 */
export interface EventFormProps {
  /** État de chargement pour désactiquer le formulaire pendant la soumission */
  isSubmitting?: boolean
  /**
   * Callback appelé à chaque changement du formulaire
   * Permet au parent de suivre les données pour des actions alternatives
   */
  onFormChange?: (data: EventFormData) => void
  /**
   * Erreur externe à afficher sur le champ nom (ex: nom dupliqué)
   * Utile pour afficher les erreurs serveur côté champ
   */
  nameError?: string | null
  /** Callback pour effacer l'erreur externe */
  onClearNameError?: () => void
}

/**
 * Données du formulaire de création d'événement
 *
 * Story 18.6: isPublished retiré (géré hors de ce formulaire — EventEditActions en édition / EventCreateBanner en création)
 * Story 18.2: opensAt reste configurable lors de la création
 */
export interface EventFormData {
  name: string
  description: string
  /** Date d'ouverture saisie, jour + heure de l'organisation (AD-6) ; `null` = ouverture immédiate. */
  opensAt: OrgDayTime | null
}

/** Données soumises : la date d'ouverture devient un instant ISO (`orgInstantOf`). */
interface EventFormSubmission {
  name: string
  description: string
  opensAt: string | null
  /** Type choisi ; absent avec un seul type (le serveur pose le défaut). */
  hourTypeId?: string
}

/**
 * Interface pour les méthodes exposées via ref
 * Story 18.6: Permet au parent de déclencher la soumission et la validation
 */
export interface EventFormRef {
  /** Retourne true si le formulaire est valide */
  validate: () => boolean
  /** Soumet le formulaire si valide, retourne les données ou null si invalide */
  submit: () => EventFormSubmission | null
  /** Retourne les données actuelles du formulaire */
  getData: () => EventFormData
}

/**
 * EventForm
 *
 * Composant de formulaire pour la création d'événements.
 * Utilise des inputs contrôlés avec useState pour le state local.
 *
 * Features :
 * - Champ Nom (requis)
 * - Champ Description (optionnel)
 * - Champ Date d'ouverture des inscriptions (optionnel) - Story 18.2
 *
 * Story 18.6: Boutons supprimés (gérés par EventFormPage footer)
 * Story 18.6: Champ État supprimé (géré hors de ce formulaire — EventEditActions en édition / EventCreateBanner en création)
 * Story 18.6: Validation et soumission exposées via ref
 */
export const EventForm = forwardRef<EventFormRef, EventFormProps>(
  function EventForm({ isSubmitting = false, onFormChange, nameError: externalNameError, onClearNameError }: EventFormProps, ref) {
    // État local du formulaire avec valeurs par défaut
    const [formData, setFormData] = useState<EventFormData>({
      name: '',
      description: '',
      opensAt: null
    })

    // État de validation pour afficher les erreurs (null = pas d'erreur)
    const [localNameError, setLocalNameError] = useState<string | null>(null)

    // L'erreur affichée est soit l'erreur externe (serveur), soit l'erreur locale (validation)
    const nameError = externalNameError || localNameError

    // Type d'heures : le défaut est présélectionné tant que l'administrateur n'a rien choisi.
    const { data: hourTypes = [] } = useHourTypes()
    const [chosenHourTypeId, setChosenHourTypeId] = useState<string | null>(null)
    const hourTypeId = chosenHourTypeId ?? hourTypes.find((type) => type.isDefault)?.id ?? null

    // Derived state: toggle Date d'ouverture is ON when opensAt has a value
    const isScheduled = !!formData.opensAt
    // Seule conversion de la saisie (AD-6) ; heure inexistante = erreur sous le champ.
    const opensAtResult = formData.opensAt ? orgInstantOf(formData.opensAt.day, formData.opensAt.time) : null
    const opensAtError = opensAtResult && !opensAtResult.ok ? opensAtResult.message : null
    // Mention FR86 rendue dans l'en-tête du panneau (CreateEventSheet) ; le champ
    // la référence, après son message éventuel.
    const hoursNoteId = orgHoursMention() === null ? null : 'opensAt-hours-note'

    /**
     * Notifie le parent des changements de données du formulaire
     */
    const notifyFormChange = useCallback((data: EventFormData) => {
      onFormChange?.(data)
    }, [onFormChange])

    /**
     * Gère le changement des champs texte/textarea
     * Masque l'erreur de validation lorsque l'utilisateur modifie le champ nom
     */
    const handleFieldChange = (field: 'name' | 'description', value: string) => {
      // Masquer l'erreur lorsque l'utilisateur modifie le champ nom
      if (field === 'name') {
        if (localNameError) {
          setLocalNameError(null)
        }
        if (externalNameError && onClearNameError) {
          onClearNameError()
        }
      }
      setFormData((prev) => {
        const newData = { ...prev, [field]: value }
        notifyFormChange(newData)
        return newData
      })
    }

    /**
     * Handler pour le toggle de programmation d'ouverture
     */
    const handleScheduledToggle = useCallback((checked: boolean) => {
      setFormData(prev => {
        const newData = {
          ...prev,
          // Défaut : maintenant, jour et heure de l'organisation.
          opensAt: checked ? (prev.opensAt || orgDayTimeOf(Date.now())) : null
        }
        notifyFormChange(newData)
        return newData
      })
    }, [notifyFormChange])

    /**
     * Valide le formulaire
     * @returns true si le formulaire est valide
     */
    const validate = useCallback((): boolean => {
      const trimmedName = formData.name.trim()
      if (!trimmedName) {
        setLocalNameError('Le nom de l\'événement est requis')
        return false
      }
      // Heure d'ouverture inexistante : déjà affichée sous le champ, rien n'est envoyé.
      return opensAtError === null
    }, [formData.name, opensAtError])

    /**
     * Soumet le formulaire si valide
     * @returns Les données à envoyer si valide (date d'ouverture en instant ISO), null sinon
     */
    const submit = useCallback((): EventFormSubmission | null => {
      if (!validate()) {
        return null
      }
      return {
        name: formData.name,
        // Normaliser l'éditeur vide (ex: <p></p>) en chaîne vide avant soumission
        description: isRichTextEmpty(formData.description) ? '' : formData.description,
        opensAt: opensAtResult?.ok ? opensAtResult.instant : null,
        // Valeur affichée envoyée telle quelle : le type vu est le type enregistré.
        ...(hasSeveralHourTypes(hourTypes) && hourTypeId ? { hourTypeId } : {}),
      }
    }, [validate, formData, opensAtResult, hourTypes, hourTypeId])

    /**
     * Retourne les données actuelles du formulaire
     */
    const getData = useCallback((): EventFormData => {
      return formData
    }, [formData])

    // Expose les méthodes via ref
    useImperativeHandle(ref, () => ({
      validate,
      submit,
      getData
    }), [validate, submit, getData])

    return (
      <div className="space-y-6">
        {/* Champ Nom */}
        <div className="space-y-2">
          <Label htmlFor="event-name">
            Nom <span className="text-destructive">*</span>
          </Label>
          <Input
            id="event-name"
            {...noPasswordManager}
            value={formData.name}
            onChange={(e) => handleFieldChange('name', e.target.value)}
            placeholder="Ex: Tournoi de Tennis 2026"
            disabled={isSubmitting}
            required
            aria-invalid={nameError !== null}
            aria-describedby={nameError ? 'name-error' : undefined}
            className={nameError ? 'border-destructive focus-visible:ring-destructive' : undefined}
          />
          {/* E1 — erreur rattachée à ce champ : inline, pas une bannière. */}
          {nameError && (
            <p id="name-error" className="text-xs text-destructive" role="alert">
              {nameError}
            </p>
          )}
        </div>

        {/* Champ Description */}
        <div className="space-y-2">
          <Label htmlFor="event-description" id="event-description-label">Description</Label>
          <RichTextEditor
            id="event-description"
            aria-labelledby="event-description-label"
            value={formData.description}
            onChange={(html) => handleFieldChange('description', isRichTextEmpty(html) ? '' : html)}
            placeholder="Décrivez votre événement..."
            maxLength={FIELD_MAX_LENGTHS.DESCRIPTION}
            disabled={isSubmitting}
            resizable
          />
        </div>

        <HourTypeField
          idPrefix="event-create"
          types={hourTypes}
          value={hourTypeId}
          onChange={(next) => setChosenHourTypeId(next)}
          disabled={isSubmitting}
        />

        {/* Champ Date d'ouverture des inscriptions - Story 18.2 */}
        <div className="space-y-3">
          <div>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="isScheduled" className="cursor-pointer min-w-0">
                Date d&apos;ouverture des inscriptions différée
              </Label>
              <ToggleSwitch
                id="isScheduled"
                checked={isScheduled}
                onCheckedChange={handleScheduledToggle}
                disabled={isSubmitting}
              />
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Les utilisateurs ne pourront réserver qu&apos;à partir de la date définie.
            </p>
          </div>
          <DateTimePicker
            id="opensAt"
            value={formData.opensAt}
            onChange={(value) => {
              setFormData(prev => {
                const newData = { ...prev, opensAt: value }
                notifyFormChange(newData)
                return newData
              })
            }}
            minDate={orgToday()}
            disabled={isSubmitting || !isScheduled}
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
        </div>

        {/* Story 18.6: Boutons supprimés - gérés par EventFormPage footer */}
      </div>
    )
  }
)
