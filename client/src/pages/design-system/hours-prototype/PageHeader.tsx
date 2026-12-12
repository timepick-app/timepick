import type { ReactNode } from 'react'
import { Typography } from '@/components/ui/typography'

interface PageHeaderProps {
  title: string
  /** À côté du titre (mention « Heures de … »). */
  titleAside?: ReactNode
  /** Actions à droite ; le CTA principal en dernier enfant (R2). */
  actions?: ReactNode
}

/** En-tête de page à dérogation D5 : titre à gauche, groupe d'actions R1 à droite. */
export function PageHeader({ title, titleAside, actions }: PageHeaderProps) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Typography variant="h1">{title}</Typography>
        {titleAside}
      </div>
      {actions && (
        <div className="flex flex-wrap justify-end gap-2 max-sm:[&>button]:flex-1">
          {actions}
        </div>
      )}
    </div>
  )
}
