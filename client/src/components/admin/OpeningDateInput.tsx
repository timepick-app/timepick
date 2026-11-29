import { useState } from 'react'
import { useUpdateOpeningDate } from '../../hooks/useEvents'
import type { Event } from '../../hooks/useEvents'
import { formatOrgInstant, orgDayTimeOf, orgInstantOf, type OrgDayTime } from '../../lib/orgTime'
import { fr } from 'date-fns/locale'
import { Button } from '../ui/button'
import { DateTimePicker } from '../ui/date-time-picker'
import { Label } from '../ui/label'

interface OpeningDateInputProps {
  event: Event
}

/**
 * Formatage de date lisible en français selon l'AC: "1er février 2026 à 09h00",
 * dans le fuseau de l'organisation.
 * @param dateString - Instant ISO 8601 à décalage
 * @returns Date formatée (ex: "1er février 2026 à 09h00")
 */
const formatOpeningDate = (dateString: string): string =>
  formatOrgInstant(dateString, "d MMMM yyyy 'à' HH'h'mm", { locale: fr }).replace(/^1\s/, '1er ')

/**
 * OpeningDateInput Component
 *
 * Affichage en mode liste pour EventCard.
 * Montre un badge avec la date d'ouverture et un bouton Modifier.
 *
 * NOTE: Ce composant n'a PAS de mode inline - c'est uniquement pour l'affichage.
 * EventDetailsTab utilise ToggleSwitch directement pour l'édition.
 */
export function OpeningDateInput({ event }: OpeningDateInputProps) {
  const { updateOpeningDate, isUpdating } = useUpdateOpeningDate()
  const [isOpen, setIsOpen] = useState(false)

  // Jour + heure de l'organisation de la date existante (AD-6).
  const initialValue: OrgDayTime | null = event.opensAt ? orgDayTimeOf(event.opensAt) : null
  const [localValue, setLocalValue] = useState<OrgDayTime | null>(initialValue)

  // Non touchée, la date d'origine repart telle quelle ; sinon seule conversion
  // de la saisie (`orgInstantOf`). Heure inexistante = erreur sous le champ.
  const untouched =
    localValue !== null && initialValue !== null &&
    localValue.day === initialValue.day && localValue.time === initialValue.time
  const result = localValue && !untouched ? orgInstantOf(localValue.day, localValue.time) : null
  const error = result && !result.ok ? result.message : null

  const handleSave = async () => {
    if (!localValue || error) return
    try {
      await updateOpeningDate(event.id, result?.ok ? result.instant : event.opensAt)
      setIsOpen(false)
    } catch {
      // Erreur gérée dans le hook
    }
  }

  const handleClear = async () => {
    try {
      await updateOpeningDate(event.id, null)
      setLocalValue(null)
      setIsOpen(false)
    } catch {
      // Erreur gérée dans le hook
    }
  }

  // Mode affichage (toujours affiché dans EventCard)
  if (!isOpen) {
    if (event.opensAt) {
      return (
        <div className="flex items-center gap-2 p-2 bg-amber-50 border border-amber-200 rounded-md">
          <svg className="h-4 w-4 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          <span className="text-sm text-amber-800">
            Ouvre le <strong>{formatOpeningDate(event.opensAt)}</strong>
          </span>
          <Button
            variant="link"
            size="sm"
            onClick={() => setIsOpen(true)}
            disabled={isUpdating}
            className="ml-auto text-xs text-amber-700 hover:text-amber-900"
          >
            Modifier
          </Button>
        </div>
      )
    }
    return (
      <Button
        variant="link"
        size="sm"
        onClick={() => setIsOpen(true)}
      >
        + Ajouter une date d&apos;ouverture
      </Button>
    )
  }

  // Mode édition
  return (
    <div className="space-y-2 p-3 border rounded-md bg-muted">
      <Label htmlFor="opening-date-input">
        Date d&apos;ouverture des inscriptions
      </Label>

      <DateTimePicker
        id="opening-date-input"
        value={localValue}
        onChange={setLocalValue}
        disabled={isUpdating}
        aria-label="Date d'ouverture des inscriptions"
        aria-invalid={!!error || undefined}
        aria-describedby={error ? 'opening-date-error' : undefined}
        className={error ? 'border-destructive focus-visible:ring-destructive' : undefined}
      />
      {/* E1 — heure inexistante (passage à l'heure d'été) : rien n'est envoyé. */}
      {error && (
        <p id="opening-date-error" className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {event.opensAt && (
          <Button
            variant="ghost"
            onClick={handleClear}
            disabled={isUpdating}
            size="sm"
            className="mr-auto text-red-600 hover:text-red-800"
          >
            Supprimer
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => {
            setIsOpen(false)
            setLocalValue(initialValue)
          }}
          disabled={isUpdating}
          size="sm"
        >
          Fermer
        </Button>
        <Button
          onClick={handleSave}
          disabled={isUpdating || !localValue || !!error}
          aria-describedby={error ? 'opening-date-error' : undefined}
          size="sm"
        >
          {isUpdating ? 'Enregistrement...' : 'Enregistrer'}
        </Button>
      </div>
    </div>
  )
}
