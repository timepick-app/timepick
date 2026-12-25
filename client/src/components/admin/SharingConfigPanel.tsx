import { useState, type ComponentProps, type ReactNode } from 'react'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import type { SharingChoice, SharingPurpose, SharingTransmission } from '@timepick/shared'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Typography } from '@/components/ui/typography'
import { SharingDetails, SharingFacts } from '@/components/sharing/SharingFacts'
import { SHARING_CHOICES, SHARING_CONTACT, SHARING_TITLE } from '@/components/sharing/sharingTexts'
import { useFocusReturn } from '@/hooks/useFocusReturn'
import {
  useAnswerSharing,
  useDismissUnerasable,
  useLiveSharingSettings,
  type AnswerSharingMutation,
} from '@/hooks/useSharingSettings'
import { formatFullName } from '@/lib/formatFullName'
import { formatOrgInstant } from '@/lib/orgTime'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'

const SAVE_FAILED = "Votre choix n'a pas été enregistré : le choix précédent reste en vigueur. Réessayez."
const switchId = (purpose: SharingPurpose) => `sharing-settings-${purpose}`

const contactLink = (
  <a href={`mailto:${SHARING_CONTACT}`} className="font-medium underline underline-offset-4">
    {SHARING_CONTACT}
  </a>
)

const CLOSED =
  "L'équipe TimePick n'accepte pas de nouvelle organisation pour le moment. Nouvel essai automatique chaque jour."

/** Ce que l'arrêt change, dit avant de le confirmer. */
const WITHDRAWAL: Record<SharingPurpose, { title: string; description: string }> = {
  feedback: {
    title: 'Arrêter la transmission des messages ?',
    description:
      "Les messages en attente ne partiront pas, même si vous redonnez votre accord. Les messages déjà transmis ne sont pas rappelés : ils restent chez l'équipe TimePick jusqu'à ce qu'elle les ait traités, 12 mois au plus, ou jusqu'à la suppression du compte de leur auteur.",
  },
  errors: {
    title: 'Arrêter la transmission des erreurs ?',
    description:
      "Plus aucune erreur ne sera transmise. Celles déjà transmises ne sont pas rappelées : elles sont effacées au bout de 30 jours.",
  },
}

/** État réel, distinct du choix que montre l'interrupteur ; expliqué seulement s'il ne suffit pas. */
const STATES: Record<
  SharingTransmission,
  { label: string; variant: ComponentProps<typeof Badge>['variant']; note?: Record<SharingPurpose, ReactNode> }
> = {
  off: { label: 'Transmission désactivée', variant: 'default' },
  active: { label: 'Transmission active', variant: 'success' },
  registering: {
    label: 'Mise en route',
    variant: 'info',
    note: {
      feedback: 'Les messages partiront automatiquement. Rien à faire.',
      errors: 'Les erreurs seront transmises dès la fin de la mise en route. Rien à faire.',
    },
  },
  closed: {
    label: 'En attente',
    variant: 'warning',
    note: { feedback: CLOSED, errors: CLOSED },
  },
  blocked: {
    label: 'Suspendue',
    variant: 'warning',
    note: {
      feedback: (
        <>
          Transmission suspendue par l&apos;équipe TimePick : les nouveaux messages restent dans votre organisation.
          Contact : {contactLink}
        </>
      ),
      errors: (
        <>
          Transmission suspendue par l&apos;équipe TimePick : les nouvelles erreurs ne lui sont plus envoyées. Contact :{' '}
          {contactLink}
        </>
      ),
    },
  },
}

/** Qui a répondu, et quand (fuseau de l'organisation). */
function answeredLabel({ answeredAt, answeredBy }: NonNullable<SharingChoice['answer']>): string {
  const author = answeredBy
    ? formatFullName(answeredBy.firstName, answeredBy.lastName)
    : 'un administrateur dont le compte a été supprimé'
  return `Choix enregistré par ${author} le ${formatOrgInstant(answeredAt, "dd/MM/yyyy 'à' HH:mm")}.`
}

/** Retirer l'alerte abandonne l'effacement automatique : confirmé d'abord. */
function UnerasableCopies({ ids }: { ids: string[] }) {
  const dismiss = useDismissUnerasable()
  const [confirming, setConfirming] = useState(false)
  const { onCloseAutoFocus } = useFocusReturn(confirming, () => document.getElementById(switchId('feedback')))
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ids.join('\n'))
      toast.success(ids.length > 1 ? 'Références copiées' : 'Référence copiée')
    } catch {
      toast.error("La copie a échoué. Sélectionnez les références à l'écran pour les copier.")
    }
  }
  return (
    <Banner variant="warning" role="status">
      <BannerDescription className="space-y-2">
        <p>
          {ids.length > 1
            ? `${ids.length} copies n'ont pas pu être effacées automatiquement. Transmettez ces références à `
            : "1 copie n'a pas pu être effacée automatiquement. Transmettez cette référence à "}
          {contactLink} :
        </p>
        <ul className="max-h-40 space-y-1 overflow-y-auto font-mono text-xs [overflow-wrap:anywhere]">
          {ids.map((id) => (
            <li key={id}>{id}</li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
            <Copy aria-hidden="true" />
            Copier
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Références transmises
          </Button>
        </div>
      </BannerDescription>
      <AlertDialog open={confirming} onOpenChange={(open) => !dismiss.isPending && setConfirming(open)}>
        <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>Avez-vous envoyé ces références ?</AlertDialogTitle>
            <AlertDialogDescription>
              L&apos;alerte disparaîtra définitivement. Sans ces références, l&apos;équipe TimePick ne peut pas savoir
              quelles copies effacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={dismiss.isPending}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={dismiss.isPending}
              onClick={(event) => {
                event.preventDefault()
                dismiss.mutate(ids, {
                  onError: (error) =>
                    toast.error(userFacingErrorMessage(error, "L'alerte n'a pas été retirée. Réessayez.")),
                  onSettled: () => setConfirming(false),
                })
              }}
            >
              {dismiss.isPending ? 'Enregistrement…' : "Oui, retirer l'alerte"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Banner>
  )
}

/** Un choix : interrupteur, état réel, et ce qui est transmis. Activer prend effet aussitôt ; désactiver demande confirmation. */
function ChoiceSettings({
  choice,
  unerasableIds,
  answer,
}: {
  choice: SharingChoice
  unerasableIds: string[]
  /** Commune aux choix : une réponse porte l'état de tous, un enregistrement à la fois. */
  answer: AnswerSharingMutation
}) {
  const { purpose } = choice
  const id = switchId(purpose)
  const [confirming, setConfirming] = useState(false)
  // Confirmation ouverte par programme, sans déclencheur Radix : le focus revient à l'interrupteur.
  const { onCloseAutoFocus } = useFocusReturn(confirming, () => document.getElementById(id))
  const texts = SHARING_CHOICES[purpose]
  const state = STATES[choice.transmission]
  const note = state.note?.[purpose]

  const save = (granted: boolean) =>
    answer.mutate(
      { origin: 'settings', answers: { [purpose]: { granted, version: choice.currentVersion } } },
      {
        onSuccess: () => toast.success(granted ? texts.savedGranted : texts.savedRefused),
        onError: (error) => toast.error(userFacingErrorMessage(error, SAVE_FAILED)),
        onSettled: () => setConfirming(false),
      },
    )

  return (
    <section aria-labelledby={`${id}-label`} className="space-y-6">
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Label id={`${id}-label`} htmlFor={id} className="leading-5">{texts.label}</Label>
            <span id={`${id}-state`} role="status">
              <Badge variant={state.variant} appearance="soft">{state.label}</Badge>
            </span>
          </div>
          <Switch
            id={id}
            checked={choice.answer?.granted ?? false}
            onCheckedChange={(checked) => (checked ? save(true) : setConfirming(true))}
            disabled={answer.isPending}
            aria-describedby={`${id}-state ${id}-note ${id}-facts`}
            className="mt-0.5"
          />
        </div>
        <div id={`${id}-note`}>
          {note &&
            (state.variant === 'warning' ? (
              <Banner variant="warning" role="status">
                <BannerDescription>{note}</BannerDescription>
              </Banner>
            ) : (
              <Typography variant="body-sm">{note}</Typography>
            ))}
        </div>
        <Typography variant="body-xs" color="muted">
          {choice.answer && `${answeredLabel(choice.answer)} `}
          {/* Un navigateur ne commence à suivre les erreurs qu'au chargement de la page. */}
          {purpose === 'errors' ? "L'arrêt prend effet immédiatement." : 'Toute modification prend effet immédiatement.'}
        </Typography>
      </div>

      {unerasableIds.length > 0 && <UnerasableCopies ids={unerasableIds} />}

      <div className="space-y-4">
        <div id={`${id}-facts`} className="space-y-2">
          {/* Sans ce titre, « Transmis » contredirait l'état affiché au-dessus. */}
          {choice.transmission !== 'active' && (
            <Typography variant="body-sm" weight="medium" as="h3">Quand la transmission est active</Typography>
          )}
          <SharingFacts purpose={purpose} />
        </div>
        <SharingDetails purpose={purpose} />
      </div>

      <AlertDialog open={confirming} onOpenChange={(open) => !answer.isPending && setConfirming(open)}>
        <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>{WITHDRAWAL[purpose].title}</AlertDialogTitle>
            <AlertDialogDescription>{WITHDRAWAL[purpose].description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={answer.isPending}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={answer.isPending}
              onClick={(event) => {
                event.preventDefault()
                save(false)
              }}
            >
              {answer.isPending ? 'Enregistrement…' : 'Arrêter la transmission'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

/**
 * Paramètres → Organisation : accords donnés ou refusés sur l'écran « Aider à
 * améliorer TimePick », modifiables à tout moment, et état de chaque transmission.
 */
export function SharingConfigPanel() {
  const { data, isError } = useLiveSharingSettings()
  const answer = useAnswerSharing()

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">{SHARING_TITLE}</CardTitle>
        <CardDescription>
          Ce que l&apos;équipe TimePick, qui développe l&apos;application, reçoit de votre organisation.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-8">
        {isError && !data && (
          <Banner variant="destructive">
            <BannerDescription>
              Vos choix n&apos;ont pas pu être chargés. Ils restent en vigueur : rechargez la page pour les voir.
            </BannerDescription>
          </Banner>
        )}
        {data?.choices.map((choice) => (
          <ChoiceSettings
            key={choice.purpose}
            choice={choice}
            answer={answer}
            unerasableIds={choice.purpose === 'feedback' ? data.unerasableFeedbackIds : []}
          />
        ))}
        {data?.errorsToOperator && (
          <section className="space-y-2">
            <Typography variant="body-sm" weight="medium" as="h3">Erreurs techniques de l&apos;application</Typography>
            <Typography variant="body-sm" color="muted">
              Votre organisation utilise son propre outil de suivi des erreurs : aucune n&apos;est transmise à
              l&apos;équipe TimePick.
            </Typography>
          </section>
        )}
        {!data && !isError && <Typography variant="body-sm" color="muted">Chargement…</Typography>}
      </CardContent>
    </Card>
  )
}
