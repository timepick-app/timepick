import { useEffect } from 'react'
import { useBrandName } from '@/hooks/useBrandName'
import { usePublicOrganization } from '@/hooks/usePublicOrganization'
import { organizationIconUrl } from '@/lib/organizationIcon'

/**
 * Tient l'en-tête du document à jour : icône de l'onglet et du raccourci, nom du
 * raccourci iPhone. Sans rendu. Les adresses fixes servent déjà la bonne icône
 * au chargement ; ce composant la change dans l'onglet déjà ouvert.
 */
export function OrganizationHead() {
  const { data } = usePublicOrganization()
  const brandName = useBrandName()
  const iconVersion = data?.iconVersion

  useEffect(() => {
    if (iconVersion === undefined) return
    document.head
      .querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"]')
      .forEach((link) => {
        const { pathname, search } = new URL(link.href)
        // Page jamais personnalisée : rien à changer, pas de requête inutile.
        if (!iconVersion && !search) return
        link.href = organizationIconUrl(pathname, iconVersion)
      })
  }, [iconVersion])

  useEffect(() => {
    document.head.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', brandName)
  }, [brandName])

  return null
}
