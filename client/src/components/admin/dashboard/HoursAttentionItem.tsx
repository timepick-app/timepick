import { Clock } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Typography } from '@/components/ui/typography'
import { counted } from '@/lib/counted'
import { AttentionRow } from './AttentionRow'

/** Déclarations d'heures à valider, dans « À traiter » : sur téléphone, le compteur du menu est replié. */
export function HoursAttentionItem({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <AttentionRow
      aria-label={`${counted(count, "déclaration d'heures", "déclarations d'heures")} à valider`}
      icon={null}
      action={
        <Button asChild variant="outline" size="sm">
          <Link to="/admin/heures?tab=declarations">Traiter</Link>
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Typography variant="body-sm" weight="medium" as="span">
          Heures déclarées
        </Typography>
        <Badge variant="warning" appearance="soft" icon={<Clock className="h-3 w-3" aria-hidden="true" />}>
          {counted(count, 'déclaration')}
        </Badge>
        <Typography variant="body-sm" color="muted" as="span">
          à valider
        </Typography>
      </div>
    </AttentionRow>
  )
}
