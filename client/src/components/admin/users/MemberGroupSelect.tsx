import { MEMBER_GROUP_NONE, type MemberGroup } from '@timepick/shared'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

const GROUP_ALL = 'all'

interface MemberGroupSelectProps {
  groups: readonly MemberGroup[]
  /** Les groupes n'ont pas pu être chargés : le filtre reste visible et le dit. */
  unavailable?: boolean
  /** Identifiant de groupe, `MEMBER_GROUP_NONE`, ou '' pour tous. */
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  /** `sm` dans une barre d'outils de table seulement. */
  size?: 'default' | 'sm'
  className?: string
}

/** Filtre « Groupe » d'une liste de membres. Rien à filtrer sans groupe : rien n'est affiché. */
export function MemberGroupSelect({
  groups,
  unavailable = false,
  value,
  onChange,
  disabled,
  size,
  className,
}: MemberGroupSelectProps) {
  if (groups.length === 0 && !unavailable) return null
  return (
    <Select
      value={unavailable ? '' : value || GROUP_ALL}
      onValueChange={(next) => onChange(next === GROUP_ALL ? '' : next)}
      disabled={disabled || unavailable}
    >
      <SelectTrigger size={size} className={className} aria-label="Filtrer par groupe">
        <SelectValue placeholder={unavailable ? 'Groupes indisponibles' : 'Tous les groupes'} />
      </SelectTrigger>
      <SelectContent className="max-w-[--radix-select-content-available-width]">
        <SelectItem value={GROUP_ALL}>Tous les groupes</SelectItem>
        <SelectItem value={MEMBER_GROUP_NONE}>Sans groupe</SelectItem>
        <SelectSeparator />
        <SelectGroup>
          <SelectLabel>Groupes</SelectLabel>
          {groups.map((group) => (
            <SelectItem key={group.id} value={group.id} className="[overflow-wrap:anywhere]">
              {group.name}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
