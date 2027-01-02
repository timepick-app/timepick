import type { CSSProperties } from 'react'
import type { HourTypeColorKey } from '@timepick/shared'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

/**
 * Couleurs de la série (clés : `HOUR_TYPE_COLORS` de `@timepick/shared`, recopiée
 * dans le CHECK de `hour_types.color` ; le `satisfies` et le test de la méta
 * bloquent toute dérive), avec leur nom français annoncé dans les choix de couleur.
 * Valeurs : jetons `--category-*` (index.css, clair et sombre).
 */
export const categoryColorLabels = {
  blue: 'Bleu',
  amber: 'Ambre',
  green: 'Vert',
  rose: 'Rose',
  violet: 'Violet',
  teal: 'Turquoise',
  orange: 'Orange',
  slate: 'Ardoise',
} as const satisfies Record<HourTypeColorKey, string>

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

/** Couleur personnalisée utilisable telle quelle : `#rrggbb`, casse indifférente. */
export function isHexColor(value: string): value is `#${string}` {
  return HEX_COLOR.test(value)
}

/** Clé de la série catégorielle (et non couleur personnalisée). */
export function isSeriesColor(value: string): value is HourTypeColorKey {
  return Object.hasOwn(categoryColorLabels, value)
}

/**
 * Valeur CSS d'une couleur de catégorie : jeton de la série, `#rrggbb` tel quel,
 * sinon le gris neutre (`--muted-foreground`). Jamais de valeur brute non vérifiée.
 */
function categoryColorValue(color: string): string {
  if (isSeriesColor(color)) return `hsl(var(--category-${color}))`
  if (isHexColor(color)) return color
  return 'hsl(var(--muted-foreground))'
}

/** Variable `--category` d'un élément teinté (`categoryTintClasses`). */
export function categoryStyle(color: string): CSSProperties {
  return { '--category': categoryColorValue(color) } as CSSProperties
}

/**
 * Fond teinté de la couleur `--category` (posée par `categoryStyle`) : 15 % de la
 * couleur sur la carte (pastille, badge de type, bloc d'heure). Texte à l'encre ≥ 4,5:1 et
 * couleur pleine ≥ 3:1 sur cette teinte, calculés depuis cette classe par
 * `__tests__/categoryColorContrast.test.ts`. Classe écrite en entier : Tailwind
 * ne lit que les littéraux.
 */
export const categoryTintClasses = 'bg-[color:color-mix(in_srgb,var(--category)_15%,hsl(var(--card)))]'

/** Formes de la primitive : pastille à code (surfaces compactes) ou badge au nom complet (listes). */
export const __categoryDotShapeKeys = ['dot', 'badge'] as const
type CategoryDotShape = (typeof __categoryDotShapeKeys)[number]

function relativeLuminance(hex: string): number {
  const rgb = Number.parseInt(hex.slice(1), 16)
  const channel = (shift: number) => {
    const value = ((rgb >> shift) & 0xff) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
}

function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

/**
 * Contraste d'une couleur personnalisée sur la carte du thème clair (blanc) :
 * sous 3:1, le contour de la pastille et du badge se détache mal ; le dialogue
 * avertit sans bloquer.
 */
export function customFillContrast(hex: `#${string}`): number {
  return contrastRatio('#ffffff', hex)
}

interface CategoryDotProps {
  /** Clé de la série, ou couleur personnalisée `#rrggbb`. Toute autre valeur rend la pastille neutre. */
  color: string
  /** Code court centré (1 ou 2 caractères) ; non rendu par le badge. */
  code: string
  /** Nom complet : étiquette accessible et infobulle de la pastille, texte du badge. */
  label: string
  /**
   * `dot` (défaut) : pastille à code des surfaces compactes (bloc de calendrier,
   * légende, choix de couleur). `badge` : nom complet sur fond teinté, partout où
   * le nom du type est écrit (listes, tableaux, options) — jamais pastille + nom.
   */
  shape?: CategoryDotShape
  /** Pastille dont le nom est écrit à côté (légende) : masquée aux technologies d'assistance, sans infobulle. */
  decorative?: boolean
  className?: string
}

/**
 * Marque d'une catégorie. Les deux formes ont le même habillage : fond teinté de
 * la couleur, bordure pleine de la couleur, texte à l'encre. Pastille : carré
 * arrondi de 20 px (plus large pour un code de deux lettres), code centré.
 * Badge : nom complet. La valeur brute d'une couleur n'est utilisée que si elle
 * respecte le motif hexadécimal.
 */
export function CategoryDot({ color, code, label, shape = 'dot', decorative = false, className }: CategoryDotProps) {
  const base = cn('inline-flex items-center border border-[color:var(--category)] text-xs text-foreground', categoryTintClasses)
  if (shape === 'badge') {
    return (
      <span style={categoryStyle(color)} className={cn(base, 'max-w-full rounded-md px-2 py-0.5 font-medium', className)}>
        <span className="truncate">{label}</span>
      </span>
    )
  }
  const dot = (
    <span
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : label}
      style={categoryStyle(color)}
      className={cn(base, 'h-5 min-w-5 shrink-0 select-none justify-center rounded px-[3px] font-semibold leading-none', className)}
    >
      {code}
    </span>
  )
  if (decorative) return dot
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>{dot}</TooltipTrigger>
        <TooltipContent className="max-w-xs">{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
