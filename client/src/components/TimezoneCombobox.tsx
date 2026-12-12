import { useMemo } from 'react'
import type { AllowedTimezone } from '@timepick/shared'
import { Combobox } from '@/components/ui/combobox'
import { timezoneLabel } from '@/lib/orgTime'

interface TimezoneComboboxProps {
  /** `id` du déclencheur, cible du `<Label htmlFor>`. */
  id: string
  /** Liste admise du serveur, seule source des choix. */
  timezones: AllowedTimezone[]
  value: string
  onChange: (timezone: string) => void
  disabled?: boolean
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}

/**
 * Choix du fuseau de l'organisation (Paramètres → Calendrier, assistant
 * d'installation), sur la primitive `Combobox`. Chaque entrée affiche
 * « identifiant — UTC±h » (FR79) ; la recherche porte sur ce libellé, donc sur
 * l'identifiant comme sur le décalage. Tant que la liste n'est pas chargée, le
 * déclencheur affiche l'identifiant brut de la valeur.
 */
export function TimezoneCombobox({ timezones, value, ...props }: TimezoneComboboxProps) {
  const options = useMemo(
    () => timezones.map((entry) => ({ value: entry.id, label: timezoneLabel(entry) })),
    [timezones],
  )

  return (
    <Combobox
      {...props}
      options={options}
      value={value}
      placeholder={value}
      searchLabel="Rechercher un fuseau"
      emptyText="Aucun fuseau ne correspond à cette recherche."
    />
  )
}
