import { useState, useEffect } from 'react'
import { SheetShell } from '../SheetShell'
import { Button } from '@/components/ui/button'
import { DateTimePicker } from '@/components/ui/date-time-picker'
import { Input } from '../ui/input'
import { Textarea } from '../ui/textarea'
import { Label } from '../ui/label'
import { Switch } from '@/components/ui/switch'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { useAdminSlots } from '../../hooks/useAdminSlots'
import { useInvitationStatus } from '../../hooks/useInvitationStatus'
import { isSlotCancelled, type Slot } from '@/types/slot'
import { AlertTriangle } from 'lucide-react'
import {
  formatOrgInstant,
  orgDayTimeOf,
  orgDaysBetween,
  orgHoursMention,
  orgInstantOf,
  orgSlotDays,
  orgToday,
  type OrgDayTime,
  type OrgInstantResult,
} from '@/lib/orgTime'
import { fr } from 'date-fns/locale'
import { Badge } from '../ui/badge'
import { counted } from '@/lib/counted'
import { cn, isMultiDaySlot, formatSlotRange, formatSlotDuration } from '@/lib/utils'
import { SlotDeleteDialog } from './events/SlotDeleteDialog'
import { SlotRoster } from './SlotRoster'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { toast } from 'sonner'
import { HourTypeField } from '@/components/hours/HourTypeField'
import { useEventDetails } from '@/hooks/useEvents'
import { useHourTypes } from '@/hooks/useHourTypes'
import { useFetchReclassification } from '@/hooks/useHours'
import { reclassificationMessage } from '@/lib/hourTypes'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog'

type DialogMode = 'create' | 'edit'

interface SlotEditDialogProps {
  slot: Slot
  open: boolean
  onOpenChange: (open: boolean) => void
}

const HOUR_MS = 3_600_000

function sameDayTime(a: OrgDayTime | null, b: OrgDayTime | null): boolean {
  return a !== null && b !== null && a.day === b.day && a.time === b.time
}

/**
 * Instant d'une borne saisie (AD-6). Inchangée depuis l'ouverture : l'instant
 * d'origine, tel quel, jamais reconverti (une heure double garde ainsi son
 * occurrence). Sinon : `orgInstantOf`, seule conversion du client.
 */
function boundInstant(value: OrgDayTime | null, initial: OrgDayTime | null, original: string): OrgInstantResult | null {
  if (!value) return null
  if (sameDayTime(value, initial)) return { ok: true, instant: original }
  return orgInstantOf(value.day, value.time)
}

/**
 * SlotEditDialog Component
 * Dialog pour créer ou modifier un créneau horaire
 *
 * Mode création (slot.id === 'new'):
 * - Utilise createSlot pour créer un nouveau créneau
 * - Pré-rempli avec les valeurs de la sélection calendrier
 * - Validation des champs (end_time > start_time, capacity > 0)
 *
 * Mode édition (slot.id !== 'new'):
 * - Utilise updateSlot pour modifier un créneau existant
 * - Pré-rempli avec les valeurs du créneau
 * - Affichage du nombre de réservations actuelles si > 0
 * - Validation: capacity >= current_bookings (si réservations existantes)
 */
export function SlotEditDialog({ slot, open, onOpenChange }: SlotEditDialogProps) {
  // Détecter automatiquement le mode: création si l'ID est 'new'
  const mode: DialogMode = slot.id === 'new' ? 'create' : 'edit'
  // Soft-delete : un créneau annulé est en lecture seule (aucune mutation possible)
  const cancelled = isSlotCancelled(slot)

  const {
    slots,
    updateSlot,
    isUpdating,
    createSlotAsync,
    isCreating,
    deleteSlotAsync,
    isDeleting,
    setAttendance,
    attendancePendingBookingId,
  } = useAdminSlots(slot.eventId)
  // `slot` est l'instantané pris à l'ouverture ; les inscrits et leur présence
  // changent pendant que le panneau reste ouvert (marquage, autre
  // administrateur, polling) : le roster se lit dans la liste vivante,
  // l'instantané ne sert que de repli (création, liste pas encore chargée).
  const liveSlot = slots.find((s) => s.id === slot.id) ?? slot
  const isPending = mode === 'create' ? isCreating : isUpdating || isDeleting
  const { users: invitees, isLoading: inviteesLoading, error: inviteesError } = useInvitationStatus(slot.eventId)
  // Lu dans la liste vivante : on inscrit et on retire depuis ce panneau.
  const currentBookings = liveSlot.currentBookings ?? 0
  // Plancher de capacité : jamais sous le nombre d'inscrits (édition) ; 1 sinon.
  const minCapacity = Math.max(1, currentBookings)
  // Date d'annulation : parse défensif. `cancelledAt` peut être une chaîne
  // invalide ; date-fns throw sur une date invalide → on éviterait un crash écran.
  const cancelledAtLabel =
    slot.cancelledAt && !Number.isNaN(new Date(slot.cancelledAt).getTime())
      ? formatOrgInstant(slot.cancelledAt, 'd MMMM yyyy', { locale: fr })
      : 'date inconnue'

  // Bornes saisies : jour + heure murale de l'organisation (AD-6), jamais un
  // `Date` du navigateur. `null` = non renseignée.
  const [start, setStart] = useState<OrgDayTime | null>(null)
  const [end, setEnd] = useState<OrgDayTime | null>(null)
  const [capacity, setCapacity] = useState(slot.capacity)
  const [description, setDescription] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)
  const [autoAdjustNote, setAutoAdjustNote] = useState<string | null>(null)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [notifyBookings, setNotifyBookings] = useState(true)
  // Type propre au créneau ; `null` = comme l'événement.
  const [hourTypeId, setHourTypeId] = useState<string | null>(null)
  // Annonce chiffrée d'un reclassement en attente de confirmation (FR91) : elle
  // remplace le formulaire dans le même panneau, jamais un dialogue empilé.
  const [reclassification, setReclassification] = useState<string | null>(null)
  const [isCheckingHours, setIsCheckingHours] = useState(false)
  const { data: hourTypes = [] } = useHourTypes()
  const { data: event } = useEventDetails(slot.eventId)
  const eventHourType = hourTypes.find((type) => type.id === event?.hourTypeId)
  const fetchReclassification = useFetchReclassification()

  // État original pour détecter les modifications (dirty state) et renvoyer
  // tels quels les instants des bornes non touchées.
  const [originalValues, setOriginalValues] = useState<{
    start: OrgDayTime | null
    end: OrgDayTime | null
    capacity: number
    description: string
    hourTypeId: string | null
  }>({ start: null, end: null, capacity: 1, description: '', hourTypeId: null })

  // Initialiser les champs avec les valeurs du slot lors de l'ouverture
  useEffect(() => {
    if (slot && open) {
      // Jour et heure de l'organisation de chaque borne : la VRAIE date de fin
      // est conservée (créneau multi-jours, AC5).
      const initialStart = orgDayTimeOf(slot.startTime)
      const initialEnd = orgDayTimeOf(slot.endTime)

      setStart(initialStart)
      setEnd(initialEnd)
      setCapacity(slot.capacity)
      setDescription(slot.description || '')
      setValidationError(null)
      setAutoAdjustNote(null)
      setNotifyBookings(true)
      setHourTypeId(slot.hourTypeId ?? null)
      setReclassification(null)

      // Sauvegarder les valeurs originales pour le dirty state
      setOriginalValues({
        start: initialStart,
        end: initialEnd,
        capacity: slot.capacity,
        description: slot.description || '',
        hourTypeId: slot.hourTypeId ?? null
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot.id, slot.startTime, slot.endTime, slot.capacity, open])

  // Modifications autres que le type : la confirmation de reclassement les annonce,
  // car « Changer le type » les enregistre aussi.
  const hasOtherChanges =
    !sameDayTime(start, originalValues.start) ||
    !sameDayTime(end, originalValues.end) ||
    capacity !== originalValues.capacity ||
    description !== originalValues.description
  // Détecter si des modifications ont été faites (dirty state)
  const hasChanges = hasOtherChanges || hourTypeId !== originalValues.hourTypeId

  // Instants envoyés : d'origine pour une borne non touchée, convertis sinon.
  const startResult = boundInstant(start, originalValues.start, slot.startTime)
  const endResult = boundInstant(end, originalValues.end, slot.endTime)
  const startInstant = startResult?.ok ? startResult.instant : ''
  const endInstant = endResult?.ok ? endResult.instant : ''
  // Heure inexistante (passage à l'heure d'été) : erreur sous le champ, aucun envoi.
  const startError = startResult && !startResult.ok ? startResult.message : null
  const endError = endResult && !endResult.ok ? endResult.message : null
  const bothValid = !!(startInstant && endInstant)

  // Incohérence de plage (fin <= début) → surligne le champ de fin en temps réel.
  const endBeforeStart = bothValid && Date.parse(endInstant) <= Date.parse(startInstant)
  // Multi-jours : badge + récap. Jamais affichés en mono-jour (FR12) ni sur une
  // plage incohérente (on montre l'erreur, pas un badge trompeur). Calculés sur
  // les instants qui seront envoyés, en jours de l'organisation.
  const isMultiDay = bothValid && !endBeforeStart && isMultiDaySlot(startInstant, endInstant)
  const rangeLabel = isMultiDay ? formatSlotRange(startInstant, endInstant) : ''
  const durationLabel = isMultiDay ? formatSlotDuration(startInstant, endInstant) : ''
  // Avertissement non bloquant : durée anormalement longue (> 7 jours), en
  // jours de l'organisation comme le badge et la durée.
  let spannedDays = 0
  if (isMultiDay) {
    const { first, last } = orgSlotDays(startInstant, endInstant)
    spannedDays = orgDaysBetween(first, last) + 1
  }
  const showLongWarning = spannedDays > 7

  // Création : le serveur refuse tout début passé (SLOT_START_IN_PAST). Calculable
  // au rendu → bouton désactivé + motif relié (R10/R11) plutôt qu'un refus au clic.
  const startInPast = mode === 'create' && !!startInstant && Date.parse(startInstant) < Date.now()
  const isFormValid = bothValid && capacity > 0 && !endBeforeStart && !startInPast
  // Motifs du blocage de l'enregistrement, rattachés au bouton (R11).
  const submitBlockerIds = [
    startError && 'edit-start-error',
    endError && 'edit-end-nonexistent',
    endBeforeStart && 'edit-end-error',
    startInPast && 'edit-start-past',
  ].filter(Boolean).join(' ') || undefined
  // Mention FR86 rattachée aux deux champs, après leur message éventuel.
  const hoursNoteId = orgHoursMention() === null ? null : 'edit-hours-note'

  const validateForm = (): boolean => {
    if (!start || !end) {
      setValidationError('Tous les champs sont obligatoires')
      return false
    }

    // Heure inexistante : déjà signalée sous le champ concerné.
    if (!bothValid) {
      return false
    }

    // Valider que la date/heure de fin est après la date/heure de début
    if (startInPast) {
      return false
    }

    if (endBeforeStart) {
      setValidationError('La date/heure de fin doit être après le début')
      return false
    }

    if (capacity <= 0) {
      setValidationError('La capacité doit être supérieure à 0')
      return false
    }

    if (description.length > 500) {
      setValidationError('La description ne peut pas dépasser 500 caractères')
      return false
    }

    // En mode édition uniquement, vérifier que la capacité n'est pas réduite
    // en dessous des réservations existantes
    if (mode === 'edit' && capacity < minCapacity) {
      setValidationError(
        `La capacité ne peut pas être inférieure à ${minCapacity} (${counted(currentBookings, 'inscrit')}).`
      )
      return false
    }

    setValidationError(null)
    return true
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    // Lecture seule : un créneau annulé ne peut pas être modifié (garde-fou en
    // plus du bouton masqué et des champs désactivés ; le serveur renvoie 409).
    if (cancelled) {
      return
    }

    if (!validateForm()) {
      return
    }

    // Mode création : le créneau suit l'événement sauf choix contraire.
    if (mode === 'create') {
      try {
        await createSlotAsync({
          startTime: startInstant,
          endTime: endInstant,
          capacity,
          description: description || undefined,
          hourTypeId,
        })
        // Fermer le dialog uniquement après succès de la création
        onOpenChange(false)
      } catch {
        // Les erreurs sont gérées par le hook (toast), ne rien faire ici
      }
      return
    }

    // Type effectif changé (« comme l'événement » compris) : confirmation
    // chiffrée s'il reclasse des heures réalisées.
    const fromTypeId = originalValues.hourTypeId ?? event?.hourTypeId
    const toTypeId = hourTypeId ?? event?.hourTypeId
    if (fromTypeId !== toTypeId) {
      setIsCheckingHours(true)
      try {
        const { minutes } = await fetchReclassification({ slotId: slot.id })
        if (minutes > 0) {
          const nameOf = (id: string | undefined) => hourTypes.find((type) => type.id === id)?.name ?? 'un type supprimé'
          setReclassification(reclassificationMessage(minutes, nameOf(fromTypeId), nameOf(toTypeId)))
          return
        }
      } catch (error) {
        toast.error(
          userFacingErrorMessage(
            error,
            "La vérification des heures concernées a échoué. Rien n'a été enregistré, vos modifications sont toujours à l'écran : réessayez."
          )
        )
        return
      } finally {
        setIsCheckingHours(false)
      }
    }
    saveEdit()
  }

  /** Mode édition : `updateSlot`, fermeture uniquement après succès. */
  const saveEdit = () => {
    updateSlot(slot.id, {
      startTime: startInstant,
      endTime: endInstant,
      capacity,
      // Toujours envoyée, même vide : absente, le serveur la laisserait inchangée.
      description,
      ...(hourTypeId !== originalValues.hourTypeId ? { hourTypeId } : {}),
      notifyBookings,
      onSuccess: () => onOpenChange(false), // Fermer le dialog uniquement après succès
    })
  }

  const handleStartChange = (next: OrgDayTime | null) => {
    // Fin synchronisée (même jour que le début, ou début vidé puis re-choisi) :
    // elle suit le nouveau jour de début — défaut zéro-friction (AC1). Une date
    // de fin distincte, déjà fixée par l'utilisateur, n'est jamais écrasée.
    const syncedEnd =
      next && end && (start === null || end.day === start.day) ? { day: next.day, time: end.time } : end
    setStart(next)
    setEnd(syncedEnd)

    // Zéro-friction : si la fin (après le sync de jour ci-dessus) tombe <= début,
    // la recaler en CONSERVANT la durée précédente (repli 1 h) — évite de re-saisir
    // la fin. On n'agit JAMAIS sur une fin encore valide (préserve le contrôle).
    const nextStart = boundInstant(next, originalValues.start, slot.startTime)
    const nextEnd = boundInstant(syncedEnd, originalValues.end, slot.endTime)
    if (!next || !nextStart?.ok || !nextEnd?.ok || Date.parse(nextEnd.instant) > Date.parse(nextStart.instant)) {
      setAutoAdjustNote(null)
      return
    }
    const durationMs =
      bothValid && Date.parse(endInstant) > Date.parse(startInstant)
        ? Date.parse(endInstant) - Date.parse(startInstant)
        : HOUR_MS
    const bumpedMs = Date.parse(nextStart.instant) + durationMs
    const bumped = orgDayTimeOf(bumpedMs)
    // Fin recalée sur la seconde occurrence d'une heure double : la saisie
    // serait relue comme la première (AD-6), une heure plus tôt. Pas de
    // recalage : l'erreur de plage reste affichée, l'utilisateur choisit.
    const reread = orgInstantOf(bumped.day, bumped.time)
    if (!reread.ok || Date.parse(reread.instant) !== bumpedMs) {
      setAutoAdjustNote(null)
      return
    }
    setEnd(bumped)
    const when =
      bumped.day !== next.day
        ? `au ${formatOrgInstant(bumpedMs, "d MMMM yyyy 'à' HH:mm", { locale: fr })}`
        : `à ${bumped.time}`
    setAutoAdjustNote(`Fin ajustée automatiquement ${when} (durée conservée).`)
  }
  const handleEndChange = (next: OrgDayTime | null) => {
    setAutoAdjustNote(null)
    setEnd(next)
  }

  return (
    <>
      {/* Gardes onInteractOutside/onEscapeKeyDown : empêchent le Sheet de se
          fermer pendant que l'AlertDialog de suppression est ouvert (sibling
          dialogs, portails Radix indépendants). */}
      <SheetShell
        open={open}
        onOpenChange={onOpenChange}
        title={
          cancelled ? (
            <span className="flex items-center gap-2">
              Créneau annulé
              <Badge variant="error" size="sm">Annulé</Badge>
            </span>
          ) : mode === 'create' ? (
            'Nouveau créneau'
          ) : (
            'Modifier le créneau'
          )
        }
        // Mention FR86 dans l'en-tête : elle vaut pour toute la plage, pas pour un champ.
        headerAside={<OrgHoursNote id="edit-hours-note" />}
        onInteractOutside={(e) => { if (deleteDialogOpen || reclassification !== null) e.preventDefault() }}
        onEscapeKeyDown={(e) => { if (deleteDialogOpen || reclassification !== null) e.preventDefault() }}
        footer={
          <div className="flex w-full flex-col gap-3">
            {/* Erreur de validation générale — dans le footer figé, toujours visible
                au clic (le corps scrollable la cachait jusqu'ici). */}
            {validationError && (
              <Banner variant="destructive" density="compact">
                <BannerDescription>{validationError}</BannerDescription>
              </Banner>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              {/* Supprimer (= annuler) — édition, créneau non annulé. Déclenchable
                  même avec des réservations (soft-delete). */}
              {mode === 'edit' && !cancelled && (
                <Button
                  type="button"
                  variant="outline-destructive"
                  className="mr-auto"
                  onClick={() => setDeleteDialogOpen(true)}
                  disabled={isPending}
                >
                  <AlertTriangle className="h-4 w-4 mr-2" />
                  Supprimer
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isPending}
              >
                Fermer
              </Button>

              {/* Enregistrer hors du <form> (footer du shell) → soumission via
                  l'attribut form="slot-form". Masqué en lecture seule. */}
              {!cancelled && (
                <Button
                  type="submit"
                  form="slot-form"
                  disabled={!isFormValid || isPending || isCheckingHours || (mode === 'edit' && !hasChanges)}
                  aria-describedby={submitBlockerIds}
                >
                  {isPending || isCheckingHours
                    ? 'Enregistrement...'
                    : mode === 'create'
                      ? 'Créer'
                      : 'Enregistrer'}
                </Button>
              )}
            </div>

            {/* Conséquence de l'action, en caption sous les boutons (remplace l'intro). */}
            {!cancelled && mode === 'edit' && (
              <p className="text-xs text-muted-foreground">
                Les modifications du créneau prennent effet à l'enregistrement.
              </p>
            )}
          </div>
        }
      >
        <form id="slot-form" onSubmit={handleSubmit} noValidate className="space-y-5">
          {/* Bandeau lecture seule pour un créneau annulé (soft-delete) */}
          {cancelled && (
            <Banner role="status">
              <BannerDescription>
                <p>
                  Annulé le {cancelledAtLabel}.
                </p>
                {slot.cancellationReason && (
                  <p className="mt-1">
                    Motif : {slot.cancellationReason}
                  </p>
                )}
              </BannerDescription>
            </Banner>
          )}

          {/* Groupe « Plage horaire » : début + fin + feedbacks de plage collés. */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="edit-start">Date et heure de début{!cancelled && ' *'}</Label>
                <DateTimePicker
                  id="edit-start"
                  value={start}
                  onChange={handleStartChange}
                  minDate={mode === 'create' ? orgToday() : undefined}
                  disabled={cancelled}
                  compact
                  aria-label="Date et heure de début"
                  aria-invalid={!!startError || startInPast || undefined}
                  aria-describedby={[startError && 'edit-start-error', startInPast && 'edit-start-past', hoursNoteId].filter(Boolean).join(' ') || undefined}
                  className={cn((startError || startInPast) && 'border-destructive focus-visible:ring-destructive')}
                />
                {startInPast && (
                  <p id="edit-start-past" role="alert" className="text-xs text-destructive">
                    Le début est déjà passé : choisissez une heure à venir.
                  </p>
                )}
                {/* Heure inexistante (passage à l'heure d'été) : E1, rien n'est envoyé. */}
                {startError && (
                  <p id="edit-start-error" role="alert" className="text-xs text-destructive">
                    {startError}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-end">Date et heure de fin{!cancelled && ' *'}</Label>
                <DateTimePicker
                  id="edit-end"
                  value={end}
                  onChange={handleEndChange}
                  minDate={start?.day}
                  disabled={cancelled}
                  compact
                  aria-label="Date et heure de fin"
                  aria-invalid={!!endError || endBeforeStart || undefined}
                  aria-describedby={
                    [
                      endError
                        ? 'edit-end-nonexistent'
                        : endBeforeStart
                          ? 'edit-end-error'
                          : autoAdjustNote && 'edit-end-autoadjust',
                      hoursNoteId,
                    ].filter(Boolean).join(' ') || undefined
                  }
                  className={cn((endError || endBeforeStart) && 'border-destructive focus-visible:ring-destructive')}
                />
                {endError && (
                  <p id="edit-end-nonexistent" role="alert" className="text-xs text-destructive">
                    {endError}
                  </p>
                )}
              </div>
            </div>

            {/* Incohérence de plage : message clair sous les champs (AC3). */}
            {endBeforeStart && (
              // R9 — role="alert" implique déjà aria-live="assertive" ; un
              // aria-live="polite" à côté contredirait l'annonce (retiré).
              <p id="edit-end-error" role="alert" className="text-xs text-destructive">
                La date/heure de fin doit être après le début.
              </p>
            )}

            {/* Confirmation neutre du recalage auto de la fin (a11y : annoncée poliment).
                Calque la grammaire du message d'erreur ci-dessus, en ton neutre. */}
            {autoAdjustNote && (
              <p id="edit-end-autoadjust" role="status" aria-live="polite" className="text-xs text-muted-foreground">
                {autoAdjustNote}
              </p>
            )}

            {/* Badge multi-jours + récap de plage (jamais en mono-jour → FR12). */}
            {isMultiDay && (
              <div className="flex flex-col gap-1.5">
                <Badge variant="info" className="self-start">
                  Multi-jours · {durationLabel}
                </Badge>
                <p className="text-sm text-muted-foreground">{rangeLabel}</p>
              </div>
            )}

            {/* Avertissement non bloquant : durée anormalement longue (> 7 jours). */}
            {showLongWarning && (
              <Banner variant="warning" role="status">
                <AlertTriangle aria-hidden="true" />
                <BannerDescription>
                  Ce créneau dure {spannedDays} jours. Vérifiez la plage avant d'enregistrer.
                </BannerDescription>
              </Banner>
            )}
          </div>

          <div className="h-px bg-border" />

          {/* Groupe « Capacité & occupation » : champ → avertissement plancher →
              preuve (roster). Proximité cause → contrainte → preuve. */}
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="edit-capacity">Capacité (nombre de participants){!cancelled && ' *'}</Label>
              <Input
                id="edit-capacity"
                type="number"
                min={minCapacity}
                // 0 = champ vide pendant la saisie : rétablir le minimum à chaque
                // frappe rendrait « 2 » ineffaçable (« 3 » donnerait « 23 »).
                value={capacity || ''}
                onChange={(e) => setCapacity(parseInt(e.target.value, 10) || 0)}
                onBlur={() => setCapacity((c) => Math.max(minCapacity, c || minCapacity))}
                required
                disabled={cancelled}
              />
              {/* Plancher silencieux : la capacité est bornée au nombre d'inscrits.
                  Indication neutre (pas une alerte) ; le roster ci-dessous fait foi. */}
              {mode === 'edit' && !cancelled && currentBookings > 0 && (
                <p className="text-xs text-muted-foreground">
                  Minimum : {currentBookings} (inscrits actuels)
                </p>
              )}
              {!cancelled && invitees.length > 0 && capacity > invitees.length && (
                <p className="text-xs text-muted-foreground">
                  La capacité dépasse le nombre d'invités ({invitees.length})
                </p>
              )}
              {!cancelled && !inviteesLoading && !inviteesError && invitees.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  Aucun invité sélectionné pour cet événement
                </p>
              )}
            </div>

            {/* Roster des inscrits et actions de présence — édition uniquement. */}
            {mode === 'edit' && (
              <SlotRoster
                key={liveSlot.id}
                roster={liveSlot.roster}
                currentBookings={currentBookings}
                capacity={liveSlot.capacity}
                management={{
                  eventId: slot.eventId,
                  slot: liveSlot,
                  blockedReason: isSlotCancelled(liveSlot)
                    ? 'Créneau annulé : ses inscrits ne peuvent plus être modifiés.'
                    : event?.isPublished === false
                      ? "Événement en brouillon : publiez-le pour inscrire ou retirer quelqu'un."
                      : null,
                  ended: Date.parse(liveSlot.endTime) < Date.now(),
                }}
                onSetAttendance={(entry, absent) =>
                  setAttendance(entry.bookingId, absent, entry.name?.trim() || 'cet inscrit')
                }
                pendingBookingId={attendancePendingBookingId}
              />
            )}
          </div>

          {/* Description */}
          <div className="space-y-2">
            <Label htmlFor="edit-description">Description</Label>
            <Textarea
              id="edit-description"
              placeholder="Ajouter une description..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={500}
              className="min-h-[80px] resize-none"
              disabled={cancelled}
            />
            {/* Compteur discret : visible seulement à l'approche de la limite (> 80 %). */}
            {description.length >= 400 && (
              <div className="flex items-center justify-between">
                <p className="text-xs text-muted-foreground">
                  {description.length}/500 caractères
                </p>
                {description.length >= 475 && (
                  <p className="text-xs text-muted-foreground">Limite de caractères presque atteinte</p>
                )}
              </div>
            )}
          </div>

          {eventHourType && (
            <HourTypeField
              idPrefix="slot"
              types={hourTypes}
              value={hourTypeId}
              onChange={setHourTypeId}
              disabled={cancelled}
              inheritFrom={eventHourType}
            />
          )}

          {mode === 'edit' && !cancelled && currentBookings > 0 && (
            <>
              <div className="h-px bg-border" />
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="notify-bookings">
                    {currentBookings === 1 ? "Notifier l'inscrit" : `Notifier les ${currentBookings} inscrits`}
                  </Label>
                  <Switch
                    id="notify-bookings"
                    checked={notifyBookings}
                    onCheckedChange={setNotifyBookings}
                    aria-describedby="notify-bookings-help"
                  />
                </div>
                <p id="notify-bookings-help" className="text-xs text-muted-foreground">
                  {notifyBookings
                    ? 'Les inscrits seront prévenus des modifications d\u2019horaire et de description.'
                    : 'Aucune notification ne sera envoyée.'}
                </p>
              </div>
            </>
          )}
        </form>
      </SheetShell>
      <AlertDialog open={reclassification !== null} onOpenChange={(o) => { if (!o && !isPending) setReclassification(null) }}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Changer le type de ce créneau ?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>{reclassification}</p>
                {hasOtherChanges && <p>Vos autres modifications seront enregistrées en même temps.</p>}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Retour</AlertDialogCancel>
            <Button type="button" onClick={saveEdit} disabled={isPending}>
              {isPending ? 'Enregistrement...' : 'Changer le type'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {mode === 'edit' && (
        <SlotDeleteDialog
          slot={liveSlot}
          open={deleteDialogOpen}
          onOpenChange={(open) => {
            setDeleteDialogOpen(open)
            if (!open) onOpenChange(false) // Close edit dialog after delete
          }}
          onConfirm={async (slotId, cancellationReason, hadReservations) => {
            try {
              await deleteSlotAsync(slotId, cancellationReason, hadReservations)
              setDeleteDialogOpen(false)
              onOpenChange(false)
            } catch {
              // Error handled by hook
            }
          }}
          isDeleting={isDeleting}
        />
      )}
    </>
  )
}
