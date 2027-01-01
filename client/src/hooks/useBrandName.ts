import { usePublicOrganization } from './usePublicOrganization'

/** Repli quand l'organisation n'a pas (encore) de nom configuré. */
export const FALLBACK_BRAND_NAME = 'TimePick'

/** Nom affiché en tête de l'application : celui de l'organisation, sinon « TimePick ». */
export function useBrandName(): string {
  const { data: organization } = usePublicOrganization()
  return organization?.name.trim() || FALLBACK_BRAND_NAME
}
