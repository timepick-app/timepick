import { useEffect, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Typography } from '@/components/ui/typography'
import { usePublicOrganization } from '@/hooks/usePublicOrganization'
import { getOrgTimezone, setOrgTimezone } from '@/lib/orgTime'

interface OrgTimezoneProviderProps {
  children: ReactNode
}

/**
 * Fournisseur racine du fuseau de l'organisation, au-dessus des routes.
 *
 * - Aucune route n'est rendue avant que `['public','organization']` soit chargé
 *   et le fuseau posé dans `lib/orgTime` : aucune heure ne s'affiche, même un
 *   instant, dans le fuseau du navigateur.
 * - Échec du chargement (ou fuseau inconnu du navigateur) : écran d'erreur avec
 *   Réessayer, sans repli sur un fuseau par défaut.
 * - Le singleton de `lib/orgTime` n'est pas réactif : quand la ressource revient
 *   avec un fuseau différent de celui en mémoire (après enregistrement, ou
 *   rafraîchissement au retour de focus), la page est rechargée. Un écran qui
 *   n'affiche aucune heure (assistant d'installation) peut adopter le nouveau
 *   fuseau sans rechargement : `adoptOrgTimezoneInPlace`.
 * - Un rafraîchissement en échec après le premier chargement ne masque pas
 *   l'application : le fuseau en mémoire reste valable.
 */
export function OrgTimezoneProvider({ children }: OrgTimezoneProviderProps) {
  const { data, isError, isFetching, refetch } = usePublicOrganization()
  // Fuseau effectivement posé par ce fournisseur. Posé pendant le rendu (motif
  // « état dérivé des props ») : React rejoue le rendu avant d'engager les
  // enfants, qui lisent donc déjà le fuseau. `setOrgTimezone` est idempotent
  // (double rendu StrictMode sans effet).
  const [appliedZone, setAppliedZone] = useState<string | null>(null)
  const zone = data?.timezone
  let invalidZone = false

  if (appliedZone === null && data !== undefined) {
    try {
      // Réponse sans `timezone` (serveur antérieur au réglage) : même échec
      // qu'un fuseau refusé, jamais un chargement sans fin.
      if (typeof zone !== 'string') throw new TypeError('champ timezone absent')
      setOrgTimezone(zone)
      setAppliedZone(zone)
    } catch (error) {
      console.error('[OrgTimezoneProvider] fuseau refusé', zone, error)
      invalidZone = true
    }
  }

  // Comparaison au fuseau en mémoire, pas à celui posé au premier chargement :
  // un fuseau adopté sur place (`adoptOrgTimezoneInPlace`) ne recharge pas.
  const zoneChanged = appliedZone !== null && zone !== undefined && zone !== getOrgTimezone()

  useEffect(() => {
    if (zoneChanged) window.location.reload()
  }, [zoneChanged])

  if (appliedZone === null && (isError || invalidZone)) {
    return (
      <div role="alert" className="min-h-screen flex items-center justify-center bg-muted/40 p-4">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle as="h1">Impossible de charger l&apos;application</CardTitle>
            <CardDescription>
              Le fuseau horaire de l&apos;association n&apos;a pas pu être récupéré : sans lui, aucune
              heure ne peut s&apos;afficher correctement. Rien n&apos;a été modifié. Vérifiez votre
              connexion, puis réessayez.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button className="w-full" disabled={isFetching} onClick={() => void refetch()}>
              {isFetching ? 'Nouvel essai…' : 'Réessayer'}
            </Button>
          </CardFooter>
        </Card>
      </div>
    )
  }

  if (appliedZone === null || zoneChanged) {
    return (
      <div role="status" className="min-h-screen flex flex-col items-center justify-center gap-4">
        <Loader2 className="size-8 animate-spin text-primary" aria-hidden="true" />
        <Typography color="muted">Chargement…</Typography>
      </div>
    )
  }

  return <>{children}</>
}
