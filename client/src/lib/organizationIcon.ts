// L'API et l'écran partagent la même origine en production (`/api`), pas en développement.
const SERVER_ORIGIN = (import.meta.env.VITE_API_URL || 'http://localhost:3000/api').replace(/\/api\/?$/, '')

/**
 * Adresse d'un fichier d'icône (`/favicon-96x96.png`…) pour une version donnée ;
 * `''` = icône TimePick. Le paramètre ne sert qu'à contourner le cache : le
 * serveur répond toujours avec l'icône en vigueur.
 */
export function organizationIconUrl(path: string, iconVersion: string): string {
  return iconVersion ? `${SERVER_ORIGIN}${path}?v=${iconVersion}` : `${path}?v=timepick`
}
