import { useState, type FormEvent } from 'react'
import { ERROR_CODES, HOUR_ENTRY_REJECTION_REASON_MAX, type AdminHoursEntryItem } from '@timepick/shared'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { SheetFooter } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { useRejectHourEntry } from '@/hooks/useHourValidation'
import { hasErrorCode } from '@/lib/apiErrorCode'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'

const ID = 'hour-entry-rejection'

interface HourEntryRejectionFormProps {
  entry: AdminHoursEntryItem
  container: 'dialog' | 'sheet'
  onCancel: () => void
  /** Refus enregistré, écrans relus : l'appelant le confirme, avec le nom du membre si l'écran ne le dit pas. */
  onDone: () => void
  /** L'heure a changé (`exists`), est déjà refusée (`already`) ou a disparu : le refus n'a plus d'objet, le message se lit hors du formulaire. */
  onStale: (message: string, state: { exists: boolean; already: boolean }) => void
}

/** Motif obligatoire du refus d'une déclaration, dans le dialogue de la file ou le panneau du membre. */
export function HourEntryRejectionForm({ entry, container, onCancel, onDone, onStale }: HourEntryRejectionFormProps) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const reject = useRejectHourEntry()

  const blocked = !reason.trim()
    ? 'Écrivez le motif : le membre en a besoin pour corriger sa déclaration.'
    : // Mêmes caractères refusés que le serveur : tout caractère de contrôle sauf le saut de ligne.
      /[^\P{Cc}\n]/u.test(reason)
      ? 'Le motif contient un caractère non autorisé (tabulation ou autre caractère invisible) : retirez-le.'
      : null

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (blocked || reject.isPending) return
    setError(null)
    reject.mutate(
      { id: entry.id, revision: entry.revision, reason: reason.trim() },
      {
        onSuccess: onDone,
        onError: (err) => {
          const message = userFacingErrorMessage(err, "Le refus n'a pas été enregistré. Votre motif est toujours à l'écran, réessayez.")
          const already = hasErrorCode(err, ERROR_CODES.HOUR_ENTRY_ALREADY_REVIEWED)
          const exists = already || hasErrorCode(err, ERROR_CODES.HOUR_ENTRY_CHANGED)
          if (exists || hasErrorCode(err, ERROR_CODES.HOUR_ENTRY_NOT_FOUND)) onStale(message, { exists, already })
          else setError(message)
        },
      },
    )
  }

  const Footer = container === 'dialog' ? DialogFooter : SheetFooter
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="space-y-2">
        <Label htmlFor={ID}>Motif du refus</Label>
        <Textarea
          id={ID}
          rows={4}
          maxLength={HOUR_ENTRY_REJECTION_REASON_MAX}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          // Le motif envoyé est celui du clic : le modifier ensuite n'y changerait rien.
          readOnly={reject.isPending}
          aria-describedby={`${ID}-count`}
        />
        <p id={`${ID}-count`} className="text-xs text-muted-foreground">
          {reason.length}/{HOUR_ENTRY_REJECTION_REASON_MAX} caractères
        </p>
      </div>
      {error && (
        <Banner variant="destructive">
          <BannerDescription>{error}</BannerDescription>
        </Banner>
      )}
      {reject.isPaused && (
        <Banner variant="warning" role="status">
          <BannerDescription>Vous êtes hors ligne : le refus partira au retour de la connexion.</BannerDescription>
        </Banner>
      )}
      {blocked && (
        <p id={`${ID}-blocked`} className="text-xs text-muted-foreground">
          {blocked}
        </p>
      )}
      <Footer className="max-sm:[&>button]:flex-1">
        <Button type="button" variant="outline" onClick={onCancel} disabled={reject.isPending && !reject.isPaused}>
          Annuler
        </Button>
        <Button
          type="submit"
          variant="outline-destructive"
          disabled={blocked !== null || reject.isPending}
          aria-describedby={blocked ? `${ID}-blocked` : undefined}
        >
          {reject.isPending && !reject.isPaused ? 'Refus…' : 'Refuser'}
        </Button>
      </Footer>
    </form>
  )
}
