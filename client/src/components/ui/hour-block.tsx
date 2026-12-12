import * as React from "react"
import { cva } from "class-variance-authority"

import { cn } from "@/lib/utils"
import { categoryStyle, categoryTintClasses } from "@/components/ui/category-dot"

export const __hourBlockKindKeys = ["booking", "entry", "absent"] as const

type HourBlockKind = (typeof __hourBlockKindKeys)[number]

/**
 * Bloc d'une heure dans un calendrier (Mes heures) : couleur du type, jamais
 * une couleur fixe. Fond teinté du type (`categoryTintClasses`) et filet
 * gauche de la couleur du type, plein pour un créneau réalisé, en pointillés
 * pour une heure déclarée ; une absence est neutre (fond `--muted` à 50 %,
 * texte `--muted-foreground`, filet gris), sans opacité sur le texte.
 * Contrastes calculés par `__tests__/categoryColorContrast.test.ts`.
 */
const hourBlockVariants = cva(
  "flex h-full w-full min-w-0 gap-x-1 overflow-hidden rounded-sm border-l-[3px] px-1.5 py-0.5 text-left text-xs leading-tight",
  {
    variants: {
      kind: {
        booking: cn("border-solid border-l-[color:var(--category)] text-foreground", categoryTintClasses),
        entry: cn("border-dashed border-l-[color:var(--category)] text-foreground", categoryTintClasses),
        absent: "border-solid border-l-muted-foreground bg-muted/50 text-muted-foreground",
      } satisfies Record<HourBlockKind, string>,
    },
  }
)

interface HourBlockProps extends React.HTMLAttributes<HTMLDivElement> {
  kind: HourBlockKind
  /** Couleur du type : clé de la série ou `#rrggbb` (valeur stockée telle quelle). Ignorée pour une absence. */
  color: string
}

/**
 * Conteneur visuel d'une heure, rendu DANS l'élément de l'événement d'un
 * calendrier (qui garde le rôle, le focus et le clic) : il remplit toute sa
 * hauteur. Le contenu (pastille, horaire, titre, « Absent ») est fourni par
 * l'appelant.
 */
export function HourBlock({ kind, color, className, style, ...props }: HourBlockProps) {
  return (
    <div
      className={cn(hourBlockVariants({ kind }), className)}
      style={kind === "absent" ? style : { ...categoryStyle(color), ...style }}
      {...props}
    />
  )
}
