import { useRef } from 'react'
import { Link } from 'react-router-dom'
import {
  FEEDBACK_STATUS_LABELS,
  FEEDBACK_STATUSES,
  FEEDBACK_TYPE_LABELS,
  type FeedbackDetail,
  type FeedbackForwardStatus,
  type FeedbackStatus,
} from '@timepick/shared'
import { OrgHoursNote } from '@/components/OrgHoursNote'
import { SheetShell } from '@/components/SheetShell'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Typography } from '@/components/ui/typography'
import { useFeedbackDetail, useRetryFeedbackForward, useUpdateFeedbackStatus } from '@/hooks/useFeedbackAdmin'
import { usePublicConfig } from '@/hooks/usePublicConfig'
import { useFocusReturn } from '@/hooks/useFocusReturn'
import { formatFullName } from '@/lib/formatFullName'
import { formatOrgInstant } from '@/lib/orgTime'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { formatFeedbackInstant } from './formatFeedbackInstant'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Instant envoyé par le navigateur de l'auteur, lu tel quel (heure qu'il voyait). */
const LOCAL_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/
const ROLE_LABELS: Record<string, string> = { admin: 'Administrateur', user: 'Membre' }
const EMPTY = '—'
const LOAD_FAILED = "Le retour n'a pas pu être chargé. Rien n'a été modifié : fermez le panneau et réessayez."

/** Chaîne non vide du contexte, sinon rien : le contexte est relu sans confiance. */
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function clientTimeOf(value: unknown): string | null {
  const raw = text(value)
  const parts = raw?.match(LOCAL_INSTANT)
  if (!parts) return raw
  const [, year, month, day, hour, minute, offset] = parts
  return `${day}/${month}/${year} ${hour}:${minute} (UTC${offset === 'Z' ? '+00:00' : offset})`
}

function viewportOf(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || !('width' in value) || !('height' in value)) return null
  const { width, height } = value
  if (typeof width !== 'number' || typeof height !== 'number') return null
  return `${width} × ${height} px`
}

/** Une erreur récente en une ligne ; forme inconnue ⇒ ignorée. */
function describeRecentError(value: unknown): { label: string; at: string | null } | null {
  if (typeof value !== 'object' || value === null) return null
  const read = (key: string): unknown => (key in value ? Reflect.get(value, key) : undefined)
  const at = text(read('at'))
  if (read('kind') === 'api') {
    const target = [text(read('method')), text(read('url'))].filter(Boolean).join(' ')
    const status = read('status')
    const code = text(read('code'))
    return {
      label: `Requête ${target || EMPTY} → ${typeof status === 'number' ? status : 'sans réponse'}${code ? ` ${code}` : ''}`,
      at,
    }
  }
  const message = text(read('message'))
  if (!message) return null
  const origin = read('kind') === 'react' ? 'Affichage' : 'Script'
  return { label: `${origin} : ${message}`, at }
}

function instantOrRaw(value: string): string {
  try {
    // Date comprise : le tampon d'erreurs peut couvrir plus d'une journée.
    return formatOrgInstant(value, 'dd/MM HH:mm:ss')
  } catch {
    return value
  }
}

/** Transmission à l'équipe TimePick ; `disabled` (question, sans accord ou accord retiré) : rien d'affiché. */
const FORWARD_BADGES: Partial<Record<FeedbackForwardStatus, { variant: BadgeVariant; label: string }>> = {
  sent: { variant: 'success', label: "Transmis à l'équipe TimePick" },
  pending: { variant: 'draft', label: 'Transmission en attente' },
  sending: { variant: 'draft', label: 'Transmission en attente' },
  failed: { variant: 'warning', label: 'Échec de la transmission' },
}

function ForwardState({ detail, onGone }: { detail: FeedbackDetail; onGone: () => void }) {
  const retry = useRetryFeedbackForward({ onGone })
  const retryRef = useRef<HTMLButtonElement>(null)
  // Le bouton est désactivé pendant l'essai, ce qui fait perdre le focus : il lui revient ensuite,
  // ou au statut si l'essai a réussi et que le bouton a disparu.
  const restoreFocus = () =>
    requestAnimationFrame(() => (retryRef.current ?? document.getElementById('feedback-status'))?.focus())
  const configured = usePublicConfig().data?.feedbackForwarding === 'active'
  const badge = FORWARD_BADGES[detail.forwardStatus]
  if (!badge) return null
  const label =
    detail.forwardStatus === 'sent' && detail.forwardNumber !== null
      ? `${badge.label} · n° ${detail.forwardNumber}`
      : badge.label
  const canRetry = configured && (detail.forwardStatus === 'failed' || detail.forwardStatus === 'pending')

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Badge variant={badge.variant}>{label}</Badge>
      {canRetry && (
        <Button
          ref={retryRef}
          variant="outline"
          onClick={() => retry.mutate(detail.id, { onSettled: restoreFocus })}
          disabled={retry.isPending}
        >
          {retry.isPending ? 'Transmission…' : 'Réessayer'}
        </Button>
      )}
    </div>
  )
}

function ContextRow({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-3 sm:gap-4">
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere] text-sm sm:col-span-2">{children ?? EMPTY}</dd>
    </div>
  )
}

function FeedbackBody({ detail, onGone }: { detail: FeedbackDetail; onGone: () => void }) {
  const update = useUpdateFeedbackStatus({ onGone })
  const context = detail.context
  const eventId = text(context.eventId)
  const role = text(context.role)
  const recentErrors = (Array.isArray(context.recentErrors) ? context.recentErrors : [])
    .map(describeRecentError)
    .filter((entry) => entry !== null)
  const authorName = formatFullName(detail.author.firstName, detail.author.lastName)

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label htmlFor="feedback-status">Statut</Label>
        <Select
          value={detail.status}
          onValueChange={(status) => update.mutate({ id: detail.id, status: status as FeedbackStatus })}
          disabled={update.isPending}
        >
          <SelectTrigger id="feedback-status" className="w-full sm:w-56">
            <SelectValue placeholder="Choisir un statut" />
          </SelectTrigger>
          <SelectContent>
            {FEEDBACK_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {FEEDBACK_STATUS_LABELS[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ForwardState detail={detail} onGone={onGone} />
        <Typography variant="body-xs" color="muted" className="tabular-nums">
          Reçu le {formatFeedbackInstant(detail.createdAt)}
          {detail.closedAt ? ` · traité le ${formatFeedbackInstant(detail.closedAt)}` : ''}
        </Typography>
      </div>

      <section className="space-y-2" aria-labelledby="feedback-message-title">
        <Typography variant="h5" as="h3" id="feedback-message-title">
          {FEEDBACK_TYPE_LABELS[detail.type]}
        </Typography>
        {/* Texte brut : ni Markdown ni HTML, les sauts de ligne de l'auteur sont gardés. */}
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm">{detail.message}</p>
      </section>

      <section className="space-y-2" aria-labelledby="feedback-author-title">
        <Typography variant="h5" as="h3" id="feedback-author-title">
          Auteur
        </Typography>
        <dl className="space-y-2">
          <ContextRow term="Nom">{authorName}</ContextRow>
          <ContextRow term="E-mail">{detail.author.email}</ContextRow>
          <ContextRow term="Rôle">{role ? (ROLE_LABELS[role] ?? role) : null}</ContextRow>
        </dl>
        <Button variant="outline" size="sm" asChild>
          <a href={`mailto:${detail.author.email}`}>Répondre par e-mail</a>
        </Button>
      </section>

      <section className="space-y-2" aria-labelledby="feedback-context-title">
        <Typography variant="h5" as="h3" id="feedback-context-title">
          Contexte technique
        </Typography>
        <dl className="space-y-2">
          {/* Chemin en texte, jamais en lien : il vient du navigateur de l'auteur. */}
          <ContextRow term="Page">{text(context.path)}</ContextRow>
          <ContextRow term="Événement">
            {eventId && UUID.test(eventId) ? (
              <Link to={`/admin/events/${eventId}/edit`} className="font-medium underline underline-offset-4">
                Ouvrir l'événement
              </Link>
            ) : null}
          </ContextRow>
          <ContextRow term="Version">{text(context.appVersion)}</ContextRow>
          <ContextRow term="Écran">{viewportOf(context.viewport)}</ContextRow>
          <ContextRow term="Langue">{text(context.language)}</ContextRow>
          <ContextRow term="Fuseau de l'auteur">{text(context.timeZone)}</ContextRow>
          <ContextRow term="Heure de l'auteur">{clientTimeOf(context.clientTime)}</ContextRow>
          <ContextRow term="Navigateur">{text(context.userAgent)}</ContextRow>
          <ContextRow term="Identifiant du suivi des erreurs">
            {text(context.sentryEventId) && <span className="font-mono text-xs">{text(context.sentryEventId)}</span>}
          </ContextRow>
        </dl>
      </section>

      <section className="space-y-2" aria-labelledby="feedback-errors-title">
        <Typography variant="h5" as="h3" id="feedback-errors-title">
          Dernières erreurs
        </Typography>
        {recentErrors.length === 0 ? (
          <Typography variant="body-sm" color="muted">
            Aucune erreur relevée avant l'envoi.
          </Typography>
        ) : (
          <ol className="space-y-2">
            {recentErrors.map((entry, index) => (
              <li key={index} className="[overflow-wrap:anywhere] text-sm">
                {entry.at && (
                  <span className="mr-2 tabular-nums text-muted-foreground">{instantOrRaw(entry.at)}</span>
                )}
                {entry.label}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}

/**
 * Panneau d'un retour sur `/admin/feedback` : statut modifiable (enregistré
 * dès le choix), message en texte brut, auteur, contexte technique joint par
 * la fenêtre de signalement.
 */
export function FeedbackSheet({
  open,
  focusFallback,
  feedbackId,
  title,
  onClose,
}: {
  open: boolean
  /** Repère du focus quand la ligne du retour n'est plus dans le tableau. */
  focusFallback: () => HTMLElement | null
  /** Retour affiché ; conservé à la fermeture, le temps de l'animation. */
  feedbackId: string | null
  /** Titre connu depuis la ligne du tableau, affiché avant la fin du chargement. */
  title: string
  onClose: () => void
}) {
  // Ouvert d'un clic sur la ligne (non focalisable), le focus revient au bouton de date de cette ligne ;
  // ligne sortie du tableau (filtre actif, retour disparu) : au repère fourni par la page.
  const { onCloseAutoFocus } = useFocusReturn(
    open,
    () =>
      (feedbackId ? document.querySelector<HTMLElement>(`[data-feedback-opener="${feedbackId}"]`) : null) ??
      focusFallback(),
  )
  const detailQuery = useFeedbackDetail(feedbackId)

  let body: React.ReactNode
  if (detailQuery.isError) {
    body = (
      <Banner variant="destructive">
        <BannerDescription>{userFacingErrorMessage(detailQuery.error, LOAD_FAILED)}</BannerDescription>
      </Banner>
    )
  } else if (!detailQuery.data) {
    body = <Typography variant="body-sm" color="muted">Chargement...</Typography>
  } else {
    body = <FeedbackBody detail={detailQuery.data} onGone={onClose} />
  }

  return (
    <SheetShell
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={title}
      headerAside={<OrgHoursNote />}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      {body}
    </SheetShell>
  )
}
