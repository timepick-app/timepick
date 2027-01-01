import { useQuery, type QueryClient } from '@tanstack/react-query'
import { getPublicOrganization, type OrganizationSettings } from '@/services/organization.service'
import { setOrgTimezone } from '@/lib/orgTime'

/**
 * Clé de cache **contractuelle** : le panneau Paramètres → Organisation
 * l'invalide après enregistrement pour que la façade et l'en-tête public
 * reflètent immédiatement la nouvelle identité, et `OrgTimezoneProvider`
 * recharge la page quand le fuseau qu'elle porte change. Ne pas renommer.
 */
export const PUBLIC_ORGANIZATION_QUERY_KEY = ['public', 'organization'] as const

/** L'identité change rarement — 5 min de fraîcheur suffisent. */
const PUBLIC_ORGANIZATION_STALE_TIME_MS = 5 * 60_000

/**
 * Identité publique de l'organisation (nom / logo / description / version de
 * l'icône + bascule façade) et fuseau horaire.
 *
 * Premier consommateur : `OrgTimezoneProvider`, à la racine, qui ne rend aucune
 * route avant le premier chargement et affiche un écran Réessayer en cas
 * d'échec. `retry: false` est délibéré : retenter trois fois avec backoff
 * maintiendrait l'application sur un écran de chargement plusieurs secondes
 * avant cet écran, où l'utilisateur relance lui-même. Les replis de la façade
 * (→ `/login`) et de l'en-tête (→ « TimePick ») ne servent plus qu'après un
 * rafraîchissement en échec.
 */
export function usePublicOrganization({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: PUBLIC_ORGANIZATION_QUERY_KEY,
    queryFn: getPublicOrganization,
    staleTime: PUBLIC_ORGANIZATION_STALE_TIME_MS,
    retry: false,
    enabled,
  })
}

/**
 * Un rafraîchissement déjà en vol (retour de focus) répondrait avec l'ancien
 * fuseau APRÈS l'écriture et l'écraserait : il est annulé d'abord. L'annulation
 * restaure l'état d'avant la requête, d'où l'`await` avant `setQueryData`.
 */
async function cancelPendingRefresh(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries({ queryKey: PUBLIC_ORGANIZATION_QUERY_KEY })
}

function patchCachedOrganization(queryClient: QueryClient, patch: Partial<OrganizationSettings>): void {
  queryClient.setQueryData<OrganizationSettings>(PUBLIC_ORGANIZATION_QUERY_KEY, (old) =>
    old ? { ...old, ...patch } : old,
  )
}

/**
 * Icône enregistrée ou rétablie : l'onglet et les aperçus la reprennent aussitôt.
 * Sans requête réseau : dans l'assistant d'installation, un rechargement de la
 * ressource pourrait ramener l'installateur à la première étape.
 */
export async function announceOrgIconChange(queryClient: QueryClient, iconVersion: string): Promise<void> {
  await cancelPendingRefresh(queryClient)
  patchCachedOrganization(queryClient, { iconVersion })
}

/**
 * Fuseau enregistré depuis un écran qui affiche des heures (Paramètres) : le
 * cache reçoit le nouveau fuseau, `OrgTimezoneProvider` le voit différer de
 * celui en mémoire et recharge la page (AD-8). Sans requête réseau : un
 * rafraîchissement en échec laisserait l'onglet dans l'ancien fuseau.
 */
export async function announceOrgTimezoneChange(queryClient: QueryClient, timezone: string): Promise<void> {
  await cancelPendingRefresh(queryClient)
  patchCachedOrganization(queryClient, { timezone })
}

/**
 * Fuseau enregistré depuis un écran qui n'affiche **aucune heure** (assistant
 * d'installation) : mémoire et cache adoptent le nouveau fuseau ensemble, donc
 * aucun rechargement — ni maintenant, ni au retour de focus, qui ramènerait
 * l'installateur au début de l'assistant. Interdit sur un écran déjà rendu
 * avec des heures : elles resteraient dans l'ancien fuseau.
 */
export async function adoptOrgTimezoneInPlace(queryClient: QueryClient, timezone: string): Promise<void> {
  // Annulation AVANT la mise en mémoire : sa restauration rend le fournisseur
  // avec l'ancien fuseau, qui différerait alors du nouveau et rechargerait.
  await cancelPendingRefresh(queryClient)
  setOrgTimezone(timezone)
  patchCachedOrganization(queryClient, { timezone })
}
