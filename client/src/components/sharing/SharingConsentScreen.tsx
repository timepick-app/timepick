import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { ERROR_CODES, sharingNeedsAnswer, type SharingChoice, type SharingPurpose } from '@timepick/shared'
import { SetupStepper } from '@/components/setup/SetupStepper'
import type { SetupStepItem } from '@/components/setup/setupSteps'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Typography } from '@/components/ui/typography'
import { formatTitle } from '@/config/pageTitle'
import { useAuth } from '@/hooks/useAuth'
import { useBrandName } from '@/hooks/useBrandName'
import { SHARING_QUERY_KEY, useAnswerSharing } from '@/hooks/useSharingSettings'
import { hasErrorCode } from '@/lib/apiErrorCode'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import { cn } from '@/lib/utils'
import { revokeSessionOnServer } from '@/services/auth.service'
import { SharingDetails, SharingFacts } from './SharingFacts'
import { SHARING_CHOICES, SHARING_TITLE } from './sharingTexts'

const SAVE_FAILED = "Votre choix n'a pas été enregistré. Il est toujours à l'écran : réessayez."
/** Même phrase que le refus du serveur : ici, la réponse est vue avant d'avoir enregistré. */
const ANSWERED_ELSEWHERE =
  'Un autre administrateur vient de répondre : sa réponse est gardée. Vous pouvez la modifier dans Paramètres › Organisation.'

interface SharingConsentScreenProps {
  choices: SharingChoice[]
  /** Étapes de l'installation dont cet écran est la dernière ; absentes hors installation. */
  steps?: SetupStepItem[]
  /** Réponse enregistrée, ou déjà donnée par un autre administrateur. */
  onClose: () => void
}

/**
 * « Aider à améliorer TimePick » : écran qu'un administrateur ne passe pas
 * sans répondre. Seuls les choix sans réponse dans leur version courante sont
 * présentés, sans réponse choisie d'avance ; les autres sont rappelés, non modifiables.
 */
export function SharingConsentScreen({ choices, steps, onClose }: SharingConsentScreenProps) {
  const { logout } = useAuth()
  const brandName = useBrandName()
  const queryClient = useQueryClient()
  const answer = useAnswerSharing()
  const [granted, setGranted] = useState<Partial<Record<SharingPurpose, boolean>>>({})
  const [error, setError] = useState<string | null>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  // Au clavier, le pied fixe ne cache pas l'élément atteint. Mesuré après le défilement
  // propre au navigateur : `scroll-margin` n'est suivi ni par Safari, ni toujours par Chrome.
  const revealAboveActions = (target: HTMLElement) => {
    if (!target.matches(':focus-visible')) return
    requestAnimationFrame(() => {
      if (!actionsRef.current) return
      const hidden = target.getBoundingClientRect().bottom + 16 - actionsRef.current.getBoundingClientRect().top
      if (hidden > 0) window.scrollBy(0, hidden)
    })
  }
  // Remplace la page demandée sans changer d'adresse : le focus dit ce qui est affiché.
  useEffect(() => titleRef.current?.focus(), [])
  // Titre rendu à la fermeture.
  useEffect(() => {
    const previous = document.title
    document.title = formatTitle(SHARING_TITLE, brandName)
    return () => {
      document.title = previous
    }
  }, [brandName])

  const asked = choices.filter(sharingNeedsAnswer)
  const settled = choices.filter((choice) => !sharingNeedsAnswer(choice))
  /** Question déjà répondue, reposée parce que son texte a changé. */
  const askedAgain = asked.some((choice) => choice.answer !== null)
  const reason = asked.some(({ purpose }) => granted[purpose] === undefined)
    ? asked.length > 1
      ? 'Répondez aux deux questions pour continuer.'
      : 'Choisissez une réponse pour continuer.'
    : null

  // Relecture en arrière-plan (retour sur l'onglet) : plus rien à demander.
  const answeredElsewhere = asked.length === 0 && !answer.isPending && !answer.isSuccess
  useEffect(() => {
    if (!answeredElsewhere) return
    toast.info(ANSWERED_ELSEWHERE)
    onClose()
  }, [answeredElsewhere, onClose])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (reason) return
    setError(null)
    answer.mutate(
      {
        origin: 'screen',
        answers: Object.fromEntries(
          asked.map(({ purpose, currentVersion }) => [purpose, { granted: granted[purpose] ?? false, version: currentVersion }]),
        ),
      },
      {
        onSuccess: () => {
          toast.success(
            asked.length > 1
              ? 'Choix enregistrés.'
              : SHARING_CHOICES[asked[0].purpose][granted[asked[0].purpose] ? 'savedGranted' : 'savedRefused'],
          )
          onClose()
        },
        onError: (err) => {
          if (hasErrorCode(err, ERROR_CODES.SHARING_ALREADY_ANSWERED)) {
            toast.info(userFacingErrorMessage(err, SAVE_FAILED))
            void queryClient.invalidateQueries({ queryKey: SHARING_QUERY_KEY })
            onClose()
            return
          }
          setError(userFacingErrorMessage(err, SAVE_FAILED))
        },
      },
    )
  }

  const handleLogout = () => {
    revokeSessionOnServer()
    logout()
    // Rechargement complet, comme le menu utilisateur : rien du compte ne reste en mémoire.
    window.location.href = '/login'
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-2xl">
        <form onSubmit={submit}>
          <CardHeader>
            <CardTitle as="h1" ref={titleRef} tabIndex={-1} className="leading-tight focus:outline-none">
              {SHARING_TITLE}
            </CardTitle>
            <CardDescription>
              L&apos;équipe TimePick développe l&apos;application que vous utilisez.
              {askedAgain &&
                " Les conditions de transmission ont changé : votre organisation doit répondre de nouveau. Sa réponse précédente s'applique d'ici là."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6" onFocus={({ target }) => revealAboveActions(target)}>
            {steps && <SetupStepper current="sharing" steps={steps} />}
            {asked.map(({ purpose }) => {
              const texts = SHARING_CHOICES[purpose]
              const id = `sharing-${purpose}`
              return (
                <section key={purpose} className="space-y-4">
                  <div className="space-y-1">
                    <Typography id={`${id}-question`} variant="h5" as="h2" weight="semibold">
                      {texts.question}
                    </Typography>
                    <Typography id={`${id}-example`} variant="body-sm" color="muted">
                      {texts.example}
                    </Typography>
                  </div>
                  <RadioGroup
                    value={granted[purpose] === undefined ? '' : granted[purpose] ? 'yes' : 'no'}
                    onValueChange={(value) => setGranted((current) => ({ ...current, [purpose]: value === 'yes' }))}
                    disabled={answer.isPending}
                    // Pas `required` : Radix pose un champ natif par option, qui bloquerait l'envoi.
                    aria-required
                    aria-labelledby={`${id}-question`}
                    aria-describedby={`${id}-example ${id}-facts`}
                    className="sm:grid-cols-2"
                  >
                    {(['yes', 'no'] as const).map((value) => (
                      <label
                        key={value}
                        htmlFor={`${id}-${value}`}
                        className={cn(
                          'flex items-start gap-3 rounded-md border p-4',
                          answer.isPending ? 'cursor-not-allowed' : 'cursor-pointer',
                        )}
                      >
                        <RadioGroupItem
                          value={value}
                          id={`${id}-${value}`}
                          aria-labelledby={`${id}-${value}-label`}
                          aria-describedby={`${id}-${value}-hint`}
                          className="mt-0.5 shrink-0"
                        />
                        <span className={cn('space-y-1', answer.isPending && 'opacity-50')}>
                          <Typography id={`${id}-${value}-label`} as="span" variant="body-sm" weight="medium" className="block">
                            {texts[value].label}
                          </Typography>
                          <Typography id={`${id}-${value}-hint`} as="span" variant="body-sm" color="muted" className="block">
                            {texts[value].hint}
                          </Typography>
                        </span>
                      </label>
                    ))}
                  </RadioGroup>
                  <div id={`${id}-facts`} className="space-y-2">
                    <Typography variant="body-sm" weight="medium" as="h3">Si vous acceptez</Typography>
                    <SharingFacts purpose={purpose} />
                  </div>
                  <SharingDetails purpose={purpose} />
                </section>
              )
            })}

            <div className="space-y-1">
              {settled.map(({ purpose, answer: given }) => (
                <Typography key={purpose} variant="body-sm" color="muted">
                  Déjà choisi : {SHARING_CHOICES[purpose].label.toLowerCase()} ({given?.granted ? 'oui' : 'non'}).
                </Typography>
              ))}
              <Typography variant="body-sm" color="muted">
                Modifiable à tout moment dans Paramètres › Organisation.
              </Typography>
            </div>
          </CardContent>
          {/* Fenêtre basse ou téléphone : l'action reste visible, le reste défile dessous. */}
          <div ref={actionsRef} className="sticky bottom-0 space-y-3 rounded-b-lg border-t bg-card px-6 py-4">
            {error && (
              <Banner variant="destructive">
                <BannerDescription>{error}</BannerDescription>
              </Banner>
            )}
            {/* Motif du blocage : frère qui précède le pied, jamais un de ses enfants (R11). */}
            {reason && (
              <Typography id="sharing-reason" variant="body-xs" color="muted" className="sm:text-right">
                {reason}
              </Typography>
            )}
            <CardFooter className="flex-col-reverse gap-2 p-0 max-sm:[&>*]:w-full sm:flex-row sm:justify-end">
              <Button type="button" variant="ghost" onClick={handleLogout} disabled={answer.isPending}>
                Se déconnecter
              </Button>
              <Button asChild variant="outline">
                <Link to="/me">Ce n&apos;est pas à moi de décider</Link>
              </Button>
              <Button
                type="submit"
                disabled={reason !== null || answer.isPending}
                aria-describedby={reason ? 'sharing-reason' : undefined}
              >
                {answer.isPending ? 'Enregistrement…' : asked.length > 1 ? 'Enregistrer mes choix' : 'Enregistrer mon choix'}
              </Button>
            </CardFooter>
          </div>
        </form>
      </Card>
    </main>
  )
}
