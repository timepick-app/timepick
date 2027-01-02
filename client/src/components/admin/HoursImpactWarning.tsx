import { AlertTriangle } from 'lucide-react'
import { Banner, BannerDescription, BannerTitle } from '@/components/ui/banner'
import { HoursTotals } from '@/components/hours/HoursTotals'
import type { HoursImpactState } from '@/hooks/useHours'

/**
 * Avertissement chiffré d'un dialogue de suppression (FR78 amendé, AD-5) :
 * heures que la suppression ferait disparaître, par type, lues par
 * `useHoursImpact`. Pour un membre, ses heures déclarées en font partie.
 * Ses heures en attente sont annoncées à part, de la même façon, jamais additionnées.
 * Rien sans heures en jeu. Pendant la lecture, le dialogue garde son action
 * désactivée ; ce texte en donne la raison. Un échec de lecture ne bloque pas
 * la suppression : il est dit, pour que la confirmation reste éclairée.
 */
export function HoursImpactWarning({ impact, isChecking, isError }: HoursImpactState) {
  if (isChecking) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Vérification des heures concernées…
      </p>
    )
  }
  if (isError) {
    return (
      <Banner variant="warning">
        <AlertTriangle aria-hidden="true" />
        <BannerDescription>
          Les heures concernées n&apos;ont pas pu être vérifiées : cette suppression peut en faire disparaître des
          exercices.
        </BannerDescription>
      </Banner>
    )
  }
  if (!impact) return null
  const hasRealized = impact.realized.some((t) => t.total.minutes > 0)
  if (!hasRealized && impact.pendingEntries === 0) return null

  // Seule la suppression d'un membre emporte des heures déclarées.
  const withAccount = impact.entries > 0 || impact.pendingEntries > 0

  // Information attendue à l'ouverture, pas une erreur : annonce polie (R9),
  // comme le texte de vérification qu'elle remplace.
  return (
    <Banner variant="warning" role="status">
      <AlertTriangle aria-hidden="true" />
      {hasRealized && (
        <>
          <BannerTitle>{withAccount ? 'Heures réalisées' : 'Heures qui disparaîtront des exercices concernés'}</BannerTitle>
          <BannerDescription className="mb-3">
            <HoursTotals hourTypes={impact.hourTypes} totals={impact.realized} />
          </BannerDescription>
        </>
      )}
      {impact.pendingEntries > 0 && (
        <>
          <BannerTitle>Heures en attente de validation</BannerTitle>
          <BannerDescription className="mb-3">
            <HoursTotals hourTypes={impact.hourTypes} totals={impact.pending} />
          </BannerDescription>
        </>
      )}
      <BannerDescription className="space-y-1">
        {impact.bookings > 0 && (
          <p>
            {impact.bookings === 1
              ? '1 participation passée ne comptera plus dans le tableau des heures, les exports et Mon agenda.'
              : `${impact.bookings} participations passées ne compteront plus dans le tableau des heures, les exports et Mon agenda.`}
          </p>
        )}
        {withAccount && <p>Ces heures seront supprimées avec le compte.</p>}
      </BannerDescription>
    </Banner>
  )
}
