import { organizationIconUrl } from '@/lib/organizationIcon'

/**
 * L'icône là où on la verra : dans un onglet, à sa taille réelle de 16 px, et sur
 * l'écran d'accueil d'un téléphone. Décoratif : l'état est écrit à côté.
 */
export function OrganizationIconPreview({ iconVersion, name }: { iconVersion: string; name: string }) {
  return (
    <span className="flex max-w-full items-center gap-6" aria-hidden="true" data-testid="organization-icon-preview">
      <span className="flex h-9 w-40 min-w-0 items-center gap-2 rounded-t-lg border border-b-0 bg-background px-3">
        <img src={organizationIconUrl('/favicon-96x96.png', iconVersion)} alt="" className="size-4 shrink-0" />
        <span className="truncate text-xs">{name}</span>
      </span>
      <span className="flex w-20 shrink-0 flex-col items-center gap-1">
        <img
          src={organizationIconUrl('/apple-touch-icon.png', iconVersion)}
          alt=""
          className="size-11 rounded-xl border"
        />
        <span className="line-clamp-2 max-w-full break-words text-center text-xs">{name}</span>
      </span>
    </span>
  )
}
