import { useQuery } from '@tanstack/react-query'
import { getPublicConfig } from '@/services/public-config.service'

/**
 * Configuration d'exécution de l'instance (`GET /api/public/config`),
 * anonyme. Injoignable ⇒ `data` absent : les appelants affichent alors la
 * version « fonction désactivée » de leurs textes. Un second essai évite
 * qu'une coupure d'un instant cache la mention de transmission toute la session.
 */
export function usePublicConfig() {
  return useQuery({ queryKey: ['public', 'config'], queryFn: getPublicConfig, retry: 1, staleTime: Infinity })
}
