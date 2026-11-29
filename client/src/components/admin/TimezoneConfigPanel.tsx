import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { AllowedTimezone, TimezoneUsage } from '@timepick/shared'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Banner, BannerDescription } from '@/components/ui/banner'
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
import { TimezoneCombobox } from '@/components/TimezoneCombobox'
import { announceOrgTimezoneChange } from '@/hooks/usePublicOrganization'
import { getOrgTimezone, timezoneLabel, utcOffsetMinutes } from '@/lib/orgTime'
import { userFacingErrorMessage } from '@/lib/userFacingErrorMessage'
import {
  getAllowedTimezones,
  getTimezoneUsage,
  isTimezoneNotAllowed,
  saveOrganizationTimezone,
} from '@/services/settings.service'

const SAVE_FAILED_MESSAGE =
  "L'enregistrement du fuseau horaire a échoué. Le fuseau actuel est conservé ; réessayez."

/** Écart signé en heures, pour la confirmation : `−6 h`, `+5 h 30`. */
function shiftLabel(minutes: number): string {
  const abs = Math.abs(minutes)
  const rest = abs % 60
  return `${minutes < 0 ? '\u2212' : '+'}${Math.floor(abs / 60)} h${rest ? ` ${String(rest).padStart(2, '0')}` : ''}`
}

/** « 12 créneaux et 2 exercices » ; les compteurs nuls sont omis. */
function usageLabel(usage: TimezoneUsage): string {
  const parts: string[] = []
  if (usage.slots > 0) parts.push(`${usage.slots} créneau${usage.slots > 1 ? 'x' : ''}`)
  if (usage.exercises > 0) parts.push(`${usage.exercises} exercice${usage.exercises > 1 ? 's' : ''}`)
  return parts.join(' et ')
}

interface PendingConfirmation {
  /** `null` : le décompte a échoué — on confirme quand même, sans chiffres. */
  usage: TimezoneUsage | null
}

/**
 * Paramètres → Calendrier : fuseau horaire de l'organisation (FR79, FR82).
 *
 * - Choix limité à la liste admise du serveur, avec recherche.
 * - Avant d'écrire, décompte des créneaux et exercices : s'il en existe (ou si
 *   le décompte échoue), une confirmation annonce les conséquences de FR82.
 * - Après succès, le fuseau renvoyé par le serveur est écrit dans le cache
 *   `['public','organization']` : `OrgTimezoneProvider` y voit un fuseau
 *   différent de celui en mémoire et recharge la page (AD-8). Aucun
 *   rechargement après un échec.
 */
export function TimezoneConfigPanel() {
  const queryClient = useQueryClient()
  const current = getOrgTimezone()
  const [selected, setSelected] = useState(current)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null)
  const [isCheckingUsage, setIsCheckingUsage] = useState(false)

  const {
    data: timezones,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useQuery<AllowedTimezone[]>({
    queryKey: ['admin', 'settings', 'timezones'],
    queryFn: () => getAllowedTimezones('admin'),
  })

  const save = useMutation({
    mutationFn: (timezone: string) => saveOrganizationTimezone(timezone, 'admin'),
    onSuccess: (saved) => announceOrgTimezoneChange(queryClient, saved),
    onError: (err) => {
      setConfirmation(null)
      if (isTimezoneNotAllowed(err)) {
        setFieldError(userFacingErrorMessage(err, SAVE_FAILED_MESSAGE))
      } else {
        toast.error(userFacingErrorMessage(err, SAVE_FAILED_MESSAGE))
      }
    },
  })

  const isDirty = selected !== current
  const isBusy = isCheckingUsage || save.isPending
  const currentEntry = timezones?.find((entry) => entry.id === current)
  const selectedEntry = timezones?.find((entry) => entry.id === selected)
  const currentLabel = currentEntry ? timezoneLabel(currentEntry) : current

  const handleSelect = (timezone: string) => {
    setSelected(timezone)
    setFieldError(null)
  }

  const handleReset = () => {
    setSelected(current)
    setFieldError(null)
  }

  const handleSave = async () => {
    setFieldError(null)
    setIsCheckingUsage(true)
    let usage: TimezoneUsage | null
    try {
      usage = await queryClient.fetchQuery({
        queryKey: ['admin', 'settings', 'timezone', 'usage'],
        queryFn: getTimezoneUsage,
        staleTime: 0,
      })
    } catch (error) {
      console.error('[TimezoneConfigPanel] décompte des créneaux et exercices en échec', error)
      usage = null
    } finally {
      setIsCheckingUsage(false)
    }
    if (usage && usage.slots === 0 && usage.exercises === 0) {
      save.mutate(selected)
    } else {
      setConfirmation({ usage })
    }
  }

  const shift =
    currentEntry && selectedEntry
      ? utcOffsetMinutes(selectedEntry.utcOffset) - utcOffsetMinutes(currentEntry.utcOffset)
      : null

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Fuseau horaire</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <p className="text-sm text-muted-foreground">
          Toutes les heures de TimePick (calendriers, listes, e-mails, exports) sont affichées et
          saisies dans ce fuseau, quel que soit celui de l&apos;appareil.
        </p>

        {isError && (
          <Banner variant="destructive">
            <BannerDescription>
              <p>
                La liste des fuseaux n&apos;a pas pu être chargée. Le fuseau actuel ({current}) reste
                en vigueur.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                disabled={isFetching}
                onClick={() => void refetch()}
              >
                {isFetching ? 'Nouvel essai…' : 'Réessayer'}
              </Button>
            </BannerDescription>
          </Banner>
        )}

        <div className="space-y-2 max-w-sm">
          <Label htmlFor="org-timezone">Fuseau horaire</Label>
          <TimezoneCombobox
            id="org-timezone"
            timezones={timezones ?? []}
            value={selected}
            onChange={handleSelect}
            disabled={isLoading || isError || isBusy}
            aria-invalid={fieldError !== null}
            aria-describedby={fieldError ? 'org-timezone-error org-timezone-help' : 'org-timezone-help'}
          />
          {fieldError && (
            <p id="org-timezone-error" className="text-xs text-destructive" role="alert">
              {fieldError}
            </p>
          )}
          <p id="org-timezone-help" className="text-xs text-muted-foreground">
            Actuel : {currentLabel}. L&apos;enregistrement recharge la page pour afficher toutes les
            heures dans le nouveau fuseau.
          </p>
        </div>

        <div className="flex flex-wrap justify-end gap-2 max-sm:[&>button]:flex-1">
          <Button type="button" variant="outline" onClick={handleReset} disabled={!isDirty || isBusy}>
            Réinitialiser
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={!isDirty || isBusy}>
            {isCheckingUsage ? 'Vérification…' : save.isPending ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </div>
      </CardContent>

      <AlertDialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open && !save.isPending) setConfirmation(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Passer au fuseau {selected} ?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  {confirmation?.usage
                    ? `L'instance contient ${usageLabel(confirmation.usage)}.`
                    : "Le nombre de créneaux et d'exercices n'a pas pu être vérifié."}{' '}
                  Aucune donnée enregistrée n&apos;est modifiée, mais :
                </p>
                <ul className="list-disc space-y-1 pl-5">
                  <li>
                    {shift === null || shift !== 0
                      ? `les heures affichées sont décalées${shift === null ? '' : ` (de ${shiftLabel(shift)} aujourd'hui)`} : chaque créneau garde le même instant ;`
                      : "les heures affichées sont identiques aujourd'hui, mais peuvent être décalées aux dates où les deux fuseaux ne changent pas d'heure en même temps ;"}
                  </li>
                  <li>
                    les heures réalisées des exercices sont recalculées : leurs dates de début et de
                    fin sont relues dans le nouveau fuseau ;
                  </li>
                  <li>les e-mails déjà envoyés et les exports déjà téléchargés ne changent pas.</li>
                </ul>
                <p>
                  La page se rechargera dans le nouveau fuseau ; les modifications non
                  enregistrées des autres onglets seront perdues.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={save.isPending}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={save.isPending}
              onClick={(event) => {
                event.preventDefault()
                save.mutate(selected)
              }}
            >
              {save.isPending ? 'Enregistrement…' : 'Changer de fuseau'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
