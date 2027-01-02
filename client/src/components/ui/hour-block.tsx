import * as React from "react"
import { cva } from "class-variance-authority"

import { cn } from "@/lib/utils"
import { categoryStyle, categoryTintClasses } from "@/components/ui/category-dot"

export const __hourBlockKindKeys = ["counted", "pending", "neutral"] as const

type HourBlockKind = (typeof __hourBlockKindKeys)[number]

/**
 * Bloc d'une heure dans un calendrier (Mes heures), à la couleur du type. Le
 * contour fin dit si l'heure compte : plein sur fond teinté (`counted`), en
 * pointillés sur fond de carte tant qu'elle attend une validation (`pending`),
 * gris sur fond gris quand elle ne compte pas (`neutral` : refus, absence).
 * Le texte neutre n'est jamais atténué par opacité.
 * Contrastes calculés par `__tests__/categoryColorContrast.test.ts`.
 */
const hourBlockVariants = cva(
  "flex h-full w-full min-w-0 gap-x-1 overflow-hidden rounded border px-1.5 py-0.5 text-left text-xs leading-tight",
  {
    variants: {
      kind: {
        counted: cn("border-[color:var(--category)] text-foreground", categoryTintClasses),
        pending: "border-dashed border-[color:var(--category)] bg-card text-foreground",
        neutral: "border-border bg-muted/50 text-muted-foreground",
      } satisfies Record<HourBlockKind, string>,
    },
  }
)

interface HourBlockProps extends React.HTMLAttributes<HTMLDivElement> {
  kind: HourBlockKind
  /** Couleur du type : clé de la série ou `#rrggbb` (valeur stockée telle quelle). Ignorée par `neutral`. */
  color: string
}

/**
 * Conteneur visuel d'une heure, rendu DANS l'élément de l'événement d'un
 * calendrier (qui garde le rôle, le focus et le clic) : il remplit toute sa
 * hauteur. Le contenu (pastille, horaire, titre, statut) est fourni par
 * l'appelant.
 */
export function HourBlock({ kind, color, className, style, ...props }: HourBlockProps) {
  return (
    <div
      className={cn(hourBlockVariants({ kind }), className)}
      style={kind === "neutral" ? style : { ...categoryStyle(color), ...style }}
      {...props}
    />
  )
}
