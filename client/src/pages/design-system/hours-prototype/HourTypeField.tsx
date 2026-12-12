import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import type { HourType } from './model'
import { HourTypeDot } from '@/components/hours/HourTypeDot'

const RADIO_MAX_TYPES = 5

interface HourTypeFieldProps {
  idPrefix: string
  types: HourType[]
  value: string
  onChange: (typeId: string) => void
  disabled?: boolean
  /** Option supplémentaire placée en premier (ex. « Comme l'événement »). */
  leadingOption?: { value: string; label: string }
}

/**
 * Champ « Type d'heures » commun au formulaire de déclaration et au formulaire
 * d'événement : RadioGroup de 2 à 5 types, Select au-delà. L'appelant ne
 * l'affiche qu'à partir de deux types.
 */
export function HourTypeField({
  idPrefix,
  types,
  value,
  onChange,
  disabled,
  leadingOption,
}: HourTypeFieldProps) {
  const useSelect = types.length > RADIO_MAX_TYPES
  return (
    <div className="space-y-2">
      <Label
        id={`${idPrefix}-type-label`}
        htmlFor={useSelect ? `${idPrefix}-type` : undefined}
      >
        Type d'heures
      </Label>
      {useSelect ? (
        <Select value={value} onValueChange={onChange} disabled={disabled}>
          <SelectTrigger
            id={`${idPrefix}-type`}
            className="w-full text-foreground"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {leadingOption && (
              <SelectItem value={leadingOption.value}>
                {leadingOption.label}
              </SelectItem>
            )}
            {types.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.name} ({t.code})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <RadioGroup
          value={value}
          onValueChange={onChange}
          aria-labelledby={`${idPrefix}-type-label`}
          disabled={disabled}
        >
          {leadingOption && (
            <label
              htmlFor={`${idPrefix}-type-${leadingOption.value}`}
              className="flex cursor-pointer items-center gap-2 text-sm"
            >
              <RadioGroupItem
                value={leadingOption.value}
                id={`${idPrefix}-type-${leadingOption.value}`}
              />
              {leadingOption.label}
            </label>
          )}
          {types.map((t) => (
            <label
              key={t.id}
              htmlFor={`${idPrefix}-type-${t.id}`}
              className={cn(
                'flex items-center gap-2 text-sm',
                disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
              )}
            >
              <RadioGroupItem value={t.id} id={`${idPrefix}-type-${t.id}`} />
              <HourTypeDot type={t} types={types} decorative />
              {t.name}
            </label>
          ))}
        </RadioGroup>
      )}
    </div>
  )
}
