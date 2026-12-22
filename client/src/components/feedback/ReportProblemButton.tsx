import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { openFeedback } from './feedbackLauncher'

interface ReportProblemButtonProps {
  /** `inline` : lien dans le texte d'une bannière ; sinon bouton secondaire d'une carte d'erreur. */
  inline?: boolean
  className?: string
}

/** « Signaler ce problème » des cartes et bannières d'erreur : fenêtre ouverte sur le type `bug`. */
export function ReportProblemButton({ inline, className }: ReportProblemButtonProps) {
  return (
    <Button
      type="button"
      variant={inline ? 'link' : 'outline'}
      className={cn(inline && 'h-auto p-0', className)}
      onClick={() => openFeedback({ type: 'bug' })}
    >
      Signaler ce problème
    </Button>
  )
}
