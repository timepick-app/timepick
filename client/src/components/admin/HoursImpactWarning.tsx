import { AlertTriangle } from 'lucide-react'
import { Banner, BannerDescription, BannerTitle } from '@/components/ui/banner'
import type { HoursImpactState } from '@/hooks/useHours'
import { formatMinutes } from '@/lib/formatMinutes'

/**
 * Avertissement chiffré d'un dialogue de suppression (FR78, AD-7) : heures
 * réalisées que la suppression ferait disparaître, lues par `useHoursImpact`.
 * Rien sans heures en jeu. Pendant la lecture, le dialogue garde son action
 * désactivée ; ce texte en donne la raison. Un échec de lecture ne bloque pas
 * la suppression : il est dit, pour que la confirmation reste éclairée.
 */
export function HoursImpactWarning({ impact, isChecking, isError }: HoursImpactState) {
  if (isChecking) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Vérification des heures réalisées concernées…
      </p>
    )
  }
  if (isError) {
    return (
      <Banner variant="warning">
        <AlertTriangle aria-hidden="true" />
        <BannerDescription>
          Les heures réalisées concernées n&apos;ont pas pu être vérifiées : cette suppression peut en faire
          disparaître des exercices.
        </BannerDescription>
      </Banner>
    )
  }
  if (!impact || impact.realized.minutes <= 0) return null

  // Accord du français : singulier sous deux heures (« 1 h 30 réalisée »).
  const disappear = impact.realized.minutes < 120 ? 'réalisée disparaîtra' : 'réalisées disparaîtront'
  const participations =
    impact.bookings > 1
      ? `${impact.bookings} participations passées ne compteront`
      : `${impact.bookings} participation passée ne comptera`
  // Information attendue à l'ouverture, pas une erreur : annonce polie (R9),
  // comme le texte de vérification qu'elle remplace.
  return (
    <Banner variant="warning" role="status">
      <AlertTriangle aria-hidden="true" />
      <BannerTitle>
        {formatMinutes(impact.realized.minutes)} {disappear} des exercices concernés
      </BannerTitle>
      <BannerDescription>
        {participations} plus dans le tableau des heures, les exports et Mon agenda.
      </BannerDescription>
    </Banner>
  )
}
