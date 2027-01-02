import type { HourType } from '@timepick/shared'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { HourTypeDot } from '@/components/hours/HourTypeDot'
import { hasSeveralHourTypes } from '@/lib/hourTypes'
import { cn } from '@/lib/utils'

/** Au-delà, la liste de boutons radio devient un `Select` (spécification § 7.3). */
const RADIO_MAX_TYPES = 5

/** Valeur interne de l'option « Comme l'événement » : Radix refuse la chaîne vide. */
const INHERIT = 'inherit'

interface HourTypeFieldProps {
  /** Préfixe des `id` du libellé et des options, unique dans l'écran. */
  idPrefix: string
  types: readonly HourType[]
  /** Type choisi ; `null` = « Comme l'événement » (seulement avec `inheritFrom`). */
  value: string | null
  onChange: (value: string | null) => void
  disabled?: boolean
  /**
   * Type de l'événement parent : ajoute en tête l'option
   * « Comme l'événement (<type>) », de valeur `null` (dialogue de créneau).
   */
  inheritFrom?: HourType
  /** Motif d'un champ désactivé ou message d'erreur, rattaché au groupe (R9, R11). */
  'aria-describedby'?: string
}

/**
 * Champ « Type d'heures », unique dans l'application (P4) : formulaire
 * d'événement, dialogue de créneau, déclaration d'heures. Boutons radio
 * côte à côte, avec retour à la ligne (un nom long prend la sienne),
 * jusqu'à 5 types, `Select` au-delà ; rien n'est rendu avec un seul type
 * (AD-5). Chaque type en badge à sa couleur, nom complet (AD-12, CategoryDot `badge`). La valeur choisie s'écrit dans la couleur normale du texte, jamais
 * dans le gris indicatif (revue du 2026-12-04).
 */
export function HourTypeField({
  idPrefix,
  types,
  value,
  onChange,
  disabled,
  inheritFrom,
  'aria-describedby': describedBy,
}: HourTypeFieldProps) {
  if (!hasSeveralHourTypes(types)) return null

  const options = [
    ...(inheritFrom ? [{ value: INHERIT, label: `Comme l'événement (${inheritFrom.name})`, type: null }] : []),
    ...types.map((type) => ({ value: type.id, label: type.name, type })),
  ]
  const selected = value ?? (inheritFrom ? INHERIT : '')
  const handleChange = (next: string) => onChange(next === INHERIT ? null : next)
  const labelId = `${idPrefix}-type-label`

  if (types.length > RADIO_MAX_TYPES) {
    return (
      <div className="space-y-2">
        <Label id={labelId} htmlFor={`${idPrefix}-type`}>
          Type d&apos;heures
        </Label>
        <Select value={selected} onValueChange={handleChange} disabled={disabled}>
          <SelectTrigger id={`${idPrefix}-type`} className="w-full" aria-describedby={describedBy}>
            <SelectValue placeholder="Choisir un type d'heures" />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value} textValue={option.label}>
                {option.type ? <HourTypeDot type={option.type} types={types} shape="badge" /> : option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <Label id={labelId}>Type d&apos;heures</Label>
      <RadioGroup
        value={selected}
        onValueChange={handleChange}
        aria-labelledby={labelId}
        aria-describedby={describedBy}
        disabled={disabled}
        className="flex flex-wrap gap-x-5"
      >
        {options.map((option) => (
          <label
            key={option.value}
            htmlFor={`${idPrefix}-type-${option.value}`}
            className={cn('flex max-w-full items-center gap-2 text-sm', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}
          >
            {/* Le cercle porte déjà sa propre atténuation : seul le libellé est atténué ici. */}
            <RadioGroupItem value={option.value} id={`${idPrefix}-type-${option.value}`} className="shrink-0" />
            <span className={cn('flex min-w-0 items-center', disabled && 'opacity-50')}>
              {option.type ? <HourTypeDot type={option.type} types={types} shape="badge" /> : option.label}
            </span>
          </label>
        ))}
      </RadioGroup>
    </div>
  )
}
