import { useEffect, useRef } from 'react'
import { Banner, BannerDescription } from '@/components/ui/banner'
import { Button } from '@/components/ui/button'
import { OFFLINE_VALIDATION_TEXT } from '@/hooks/useHourValidation'

/**
 * Validation suspendue hors ligne, lancée depuis une liste : dit l'attente et
 * permet d'y renoncer. Amené à la vue : la ligne validée peut être bien plus bas.
 */
export function OfflineValidationBanner({ onAbandon }: { onAbandon: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  // Accolades : Chrome récent renvoie une promesse, que React refuserait comme nettoyage.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <Banner ref={ref} variant="warning" role="status" className="scroll-mt-20 lg:scroll-mt-6">
      <BannerDescription className="flex flex-wrap items-center justify-between gap-2">
        {OFFLINE_VALIDATION_TEXT}
        <Button variant="outline" size="sm" onClick={onAbandon}>
          Annuler
        </Button>
      </BannerDescription>
    </Banner>
  )
}
