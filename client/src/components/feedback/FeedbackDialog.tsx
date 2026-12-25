import { useEffect, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { FEEDBACK_MESSAGE_MAX, FEEDBACK_TYPE_LABELS, FEEDBACK_TYPES, type FeedbackType } from '@timepick/shared'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { Typography } from '@/components/ui/typography'
import { buildFeedbackContext } from '@/lib/feedbackContext'
import { usePublicConfig } from '@/hooks/usePublicConfig'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { sendFeedback, type FeedbackSent } from '@/services/feedback.service'

/** Saisie en cours : elle survit à une fermeture de la fenêtre, jusqu'à l'envoi réussi. */
export interface FeedbackDraft {
  type: FeedbackType | null
  message: string
}

const TITLE = 'Envoyer un retour'
const DESCRIPTION = "Un problème, une idée ou une question : votre message sera lu par l'équipe de votre organisation."
/** Transmission à l'équipe TimePick active : seules les questions restent dans l'organisation. */
const DESCRIPTION_FORWARDING =
  "Un problème, une idée ou une question. Les problèmes et les idées sont aussi transmis à l'équipe TimePick, qui développe l'application ; les questions restent dans votre organisation."
const SEND_FAILED = "L'envoi a échoué. Votre message est toujours à l'écran, réessayez."
/**
 * Pas de réponse du serveur (coupure, délai) : on ne sait pas si le message
 * est arrivé, et l'utilisateur ne peut pas le vérifier dans l'application.
 * La copie par e-mail est le seul indice qu'il a.
 */
const NO_RESPONSE =
  "Le serveur n'a pas répondu. Votre message est toujours à l'écran ; s'il est déjà parti, vous en recevrez la copie par e-mail."
const TRANSPORT_CODES: Record<string, true> = { ERR_NETWORK: true, ECONNABORTED: true, ETIMEDOUT: true }

function sendFailedMessage(error: unknown): string {
  const failure = (error ?? {}) as { code?: string; response?: unknown }
  if (!failure.response && failure.code && TRANSPORT_CODES[failure.code]) return NO_RESPONSE
  return userFacingErrorMessage(error, SEND_FAILED)
}
const SENT = "Merci, votre message a été transmis à l'équipe de votre organisation."
const SENT_FORWARDED = "Merci, votre message a été reçu. Une copie sans votre nom ni votre e-mail est transmise à l'équipe TimePick."
const ACKNOWLEDGED = 'Vous recevrez aussi votre message par e-mail.'
/** Annonce de la limite à l'approche, pas à chaque frappe. */
const MESSAGE_WARN = 100
const ID = 'feedback'

const MESSAGE_LABELS: Record<FeedbackType, string> = {
  bug: "Que s'est-il passé ?",
  idea: 'Quelle est votre idée ?',
  question: "Qu'essayiez-vous de faire ?",
}

/**
 * Texte envoyé : sauts de ligne Windows ramenés à `\n`, caractères de contrôle
 * retirés (sauf saut de ligne et tabulation). Un caractère collé par erreur
 * ferait sinon refuser le message par le serveur.
 */
const cleanMessage = (message: string) =>
  message.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim()

interface FeedbackFormProps {
  container: 'dialog' | 'sheet'
  draft: FeedbackDraft
  onDraftChange: (draft: FeedbackDraft) => void
  onClose: () => void
  onSent: () => void
  pending: boolean
  onPendingChange: (pending: boolean) => void
  forwarding: boolean
}

function FeedbackForm({ container, draft, onDraftChange, onClose, onSent, pending, onPendingChange, forwarding }: FeedbackFormProps) {
  // Échec d'envoi : dans la fenêtre, au-dessus des boutons, jusqu'au prochain
  // essai (R15). Un toast passerait sous les boutons de la fenêtre restée ouverte.
  const [sendError, setSendError] = useState<string | null>(null)
  const message = cleanMessage(draft.message)
  // Motif du blocage, une condition à la fois (R10) : le type d'abord, puis le message.
  const reason = !draft.type
    ? "Choisissez le type de message pour l'envoyer."
    : !message
      ? "Écrivez votre message pour l'envoyer."
      : null
  const Footer = container === 'dialog' ? DialogFooter : SheetFooter

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (reason || !draft.type || pending) return
    setSendError(null)
    onPendingChange(true)
    let sent: FeedbackSent
    try {
      sent = await sendFeedback({ type: draft.type, message, context: buildFeedbackContext(), forwardingAnnounced: forwarding })
    } catch (error) {
      setSendError(sendFailedMessage(error))
      onPendingChange(false)
      return
    }
    onPendingChange(false)
    // Destinataire tel que décidé par le serveur ; la copie n'est annoncée que si elle est partie.
    const thanks = sent.forwarded ? SENT_FORWARDED : SENT
    toast.success(sent.acknowledgementSent ? `${thanks} ${ACKNOWLEDGED}` : thanks)
    onSent()
  }

  return (
    <form onSubmit={submit} className={container === 'dialog' ? 'space-y-4' : 'space-y-6'} noValidate>
      <div className="space-y-2">
        <Label id={`${ID}-type-label`}>Type de message</Label>
        <RadioGroup
          value={draft.type ?? ''}
          onValueChange={(type) => onDraftChange({ ...draft, type: type as FeedbackType })}
          aria-labelledby={`${ID}-type-label`}
          disabled={pending}
        >
          {FEEDBACK_TYPES.map((type) => (
            <label key={type} htmlFor={`${ID}-type-${type}`} className="flex cursor-pointer items-center gap-2 text-sm">
              <RadioGroupItem value={type} id={`${ID}-type-${type}`} />
              {FEEDBACK_TYPE_LABELS[type]}
            </label>
          ))}
        </RadioGroup>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${ID}-message`}>{draft.type ? MESSAGE_LABELS[draft.type] : 'Votre message'}</Label>
        <Textarea
          id={`${ID}-message`}
          rows={5}
          maxLength={FEEDBACK_MESSAGE_MAX}
          value={draft.message}
          onChange={(e) => onDraftChange({ ...draft, message: e.target.value })}
          aria-describedby={`${ID}-message-count`}
          disabled={pending}
        />
        <p id={`${ID}-message-count`} className="text-xs text-muted-foreground">
          {draft.message.length}/{FEEDBACK_MESSAGE_MAX} caractères
        </p>
        <p className="sr-only" aria-live="polite">
          {draft.message.length >= FEEDBACK_MESSAGE_MAX
            ? `Limite de ${FEEDBACK_MESSAGE_MAX} caractères atteinte : la suite n'est pas prise en compte.`
            : draft.message.length >= FEEDBACK_MESSAGE_MAX - MESSAGE_WARN
              ? `Moins de ${MESSAGE_WARN} caractères restants.`
              : ''}
        </p>
      </div>

      <div className="space-y-2">
        <Typography variant="body-xs" color="muted">
          Votre message est lu par l&apos;équipe de votre organisation et conservé tant que votre compte existe.
          N&apos;y indiquez pas d&apos;informations personnelles sur d&apos;autres personnes. La page, la version de
          l&apos;application, votre navigateur, la taille de l&apos;écran, la langue, le fuseau et l&apos;heure, votre
          rôle, les dernières erreurs rencontrées et leur numéro de suivi sont joints automatiquement.
        </Typography>
        {forwarding && (
          <Typography variant="body-xs" color="muted">
            La copie transmise, sans votre nom ni votre e-mail, est gardée sur le serveur de l&apos;équipe TimePick, en
            France. Elle est effacée une fois traitée, 12 mois au plus ; son effacement est aussi demandé si votre
            compte est supprimé.
          </Typography>
        )}
        {/* Nouvel onglet : la saisie en cours reste à l'écran. */}
        <Button asChild variant="link" className="h-auto p-0 text-xs font-normal">
          <a href="/confidentialite" target="_blank" rel="noopener noreferrer">
            En savoir plus sur la confidentialité
          </a>
        </Button>
      </div>

      {/* Panneau de téléphone : actions et motif toujours visibles, le reste défile dessous. */}
      <div
        className={
          container === 'dialog' ? 'space-y-4' : 'sticky -bottom-6 -mx-6 -mb-6 space-y-3 border-t bg-background px-6 py-4'
        }
      >
        {sendError && (
          <Banner variant="destructive">
            <BannerDescription>{sendError}</BannerDescription>
          </Banner>
        )}
        {/* Motif du blocage : frère qui précède le pied, jamais un de ses enfants (R11). */}
        {reason && (
          <p id={`${ID}-reason`} className="text-xs text-muted-foreground">
            {reason}
          </p>
        )}
        <Footer className="max-sm:[&>button]:flex-1">
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Annuler
          </Button>
          <Button type="submit" disabled={reason !== null || pending} aria-describedby={reason ? `${ID}-reason` : undefined}>
            {pending ? 'Envoi…' : 'Envoyer'}
          </Button>
        </Footer>
      </div>
    </form>
  )
}

interface FeedbackDialogProps {
  open: boolean
  /** `Sheet` bas sous `md`, `Dialog` au-dessus ; choisi par l'appelant à l'ouverture. */
  sheet: boolean
  draft: FeedbackDraft
  onDraftChange: (draft: FeedbackDraft) => void
  onClose: () => void
  /** Envoi réussi : l'appelant vide la saisie et ferme. */
  onSent: () => void
  /** Focus rendu à l'ouvreur : la fenêtre est ouverte par programme, sans `DialogTrigger`. */
  onCloseAutoFocus: (event: Event) => void
}

/**
 * Fenêtre de signalement, partagée par l'hôte de l'application
 * (`FeedbackHost`) et par la carte d'`ErrorBoundary`, qui ne dépend d'aucun
 * contexte. Focus à l'ouverture sur le type de message, ou sur le message
 * quand le type est déjà choisi. Pas de fermeture pendant l'envoi.
 */
export function FeedbackDialog({ open, sheet, draft, onDraftChange, onClose, onSent, onCloseAutoFocus }: FeedbackDialogProps) {
  const [pending, setPending] = useState(false)
  const { data: config, refetch } = usePublicConfig()
  // Saisie commencée sous « reste dans votre organisation » : cette annonce tient jusqu'à la
  // fermeture, même si la relecture apprend ensuite que la transmission est active.
  const [startedPrivate, setStartedPrivate] = useState(false)
  const forwarding = config?.feedbackForwarding === 'active' && !startedPrivate
  // L'accord de l'administrateur a pu changer depuis le chargement de l'onglet : relu à chaque
  // ouverture. Ce qui est affiché à l'envoi part avec le message, et prime côté serveur.
  useEffect(() => {
    if (open) void refetch({ cancelRefetch: false })
  }, [open, refetch])
  const description = forwarding ? DESCRIPTION_FORWARDING : DESCRIPTION
  const change = (next: FeedbackDraft) => {
    if (!forwarding) setStartedPrivate(true)
    onDraftChange(next)
  }
  const close = () => {
    setStartedPrivate(false)
    onClose()
  }
  const onOpenChange = (next: boolean) => {
    if (!next && !pending) close()
  }
  const focusFirstField = (event: Event) => {
    event.preventDefault()
    const target = draft.type ? `#${ID}-message` : `#${ID}-type-${FEEDBACK_TYPES[0]}`
    ;(event.currentTarget as HTMLElement).querySelector<HTMLElement>(target)?.focus()
  }
  const form = (container: 'dialog' | 'sheet') => (
    <FeedbackForm
      container={container}
      draft={draft}
      onDraftChange={change}
      onClose={close}
      onSent={() => {
        setStartedPrivate(false)
        onSent()
      }}
      pending={pending}
      onPendingChange={setPending}
      forwarding={forwarding}
    />
  )

  return sheet ? (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" onOpenAutoFocus={focusFirstField} onCloseAutoFocus={onCloseAutoFocus} className="flex max-h-[92dvh] scroll-pb-40 flex-col gap-6 overflow-y-auto rounded-t-lg">
        <SheetHeader>
          <SheetTitle>{TITLE}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        {form('sheet')}
      </SheetContent>
    </Sheet>
  ) : (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onOpenAutoFocus={focusFirstField} onCloseAutoFocus={onCloseAutoFocus} className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{TITLE}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {form('dialog')}
      </DialogContent>
    </Dialog>
  )
}
