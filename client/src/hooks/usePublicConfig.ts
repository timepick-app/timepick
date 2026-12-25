import { useQuery } from '@tanstack/react-query'
import { getPublicConfig } from '@/services/public-config.service'

export const PUBLIC_CONFIG_QUERY_KEY = ['public', 'config'] as const

/**
 * Configuration d'exécution de l'instance (`GET /api/public/config`),
 * anonyme. Injoignable ⇒ `data` absent : les appelants affichent alors la
 * version « fonction désactivée » de leurs textes. Un second essai évite
 * qu'une coupure d'un instant cache la mention de transmission toute la session.
 * Jamais relue d'elle-même : la fenêtre de retour la relit à son ouverture, pour
 * que son texte ne change pas pendant la saisie.
 */
export function usePublicConfig() {
  return useQuery({ queryKey: PUBLIC_CONFIG_QUERY_KEY, queryFn: getPublicConfig, retry: 1, staleTime: Infinity })
}
