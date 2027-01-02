import { Globe } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { orgHoursMention } from '@/lib/orgTime'
import { ofName } from '@/lib/ofName'

interface OrgHoursNoteProps {
  /** Pour rattacher la mention aux champs de date par `aria-describedby`. */
  id?: string
  className?: string
}

/**
 * Mention « Heures de … » (FR86, AD-9) : seul composant qui la rend, sur les
 * surfaces listées par FR86 (calendriers, liste et tiroir des créneaux du jour,
 * Mon agenda, formulaires de créneau et de date d'ouverture), et sur la page
 * Retours de l'admin (tableau et panneau d'un retour). Rien quand le
 * navigateur a les décalages de l'organisation ; la décision est celle de
 * `orgHoursMention`.
 *
 * Métadonnée de contexte, pas texte d'aide d'un champ : `Badge` `info` soft,
 * placé dans l'en-tête de la surface, à côté de son titre. Sans rôle ni région
 * live : la valeur ne change pas pendant la vie de la page, un changement de
 * fuseau la recharge (AD-8). Le lecteur d'écran entend aussi pourquoi.
 */
export function OrgHoursNote({ id, className }: OrgHoursNoteProps) {
  const label = orgHoursMention()
  if (label === null) return null
  return (
    <Badge
      variant="info"
      appearance="soft"
      size="sm"
      icon={<Globe className="size-3" aria-hidden="true" />}
      id={id}
      className={className}
    >
      {`Heures ${ofName(label)}`}
      <span className="sr-only">, fuseau de l'association</span>
    </Badge>
  )
}
