import { Badge } from '@/components/ui/badge'

interface ExerciseOptionLabelProps {
  name: string
  isReference: boolean
}

/**
 * Exercice dans un sélecteur, liste et champ refermé : le badge « Référence »
 * suit le nom. Un nom long passe à la ligne dans la liste et se coupe dans le
 * champ (un `button`), sans jamais pousser le badge dehors.
 */
export function ExerciseOptionLabel({ name, isReference }: ExerciseOptionLabelProps) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 [button_&]:truncate">{name}</span>
      {isReference && (
        <>
          {' '}
          <Badge variant="info" className="shrink-0">
            Référence
          </Badge>
        </>
      )}
    </span>
  )
}
