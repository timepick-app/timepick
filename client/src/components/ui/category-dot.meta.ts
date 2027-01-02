import type { ComponentMeta } from './_meta/types'

export const categoryDotMeta: ComponentMeta = {
  name: 'CategoryDot',
  importPath: '@/components/ui/category-dot',
  summary:
    "Marque d'une catégorie (type d'heures), en deux formes. Même habillage pour les deux : fond teinté de la couleur (15 % sur la carte, `categoryTintClasses`, la même teinte que `HourBlock`), bordure pleine de la couleur, texte à l'encre (`--foreground`). **Pastille** (`shape=\"dot\"`, défaut) : carré arrondi de 20 px (`h-5 min-w-5 rounded`) portant un code court centré (1 ou 2 caractères, `text-xs font-semibold`) : réservée aux surfaces compactes où le nom n'est pas écrit (bloc de calendrier, cellule de mois) et à la légende qui l'explique, ainsi qu'à l'aperçu d'une couleur dans le choix de couleur. **Badge** (`shape=\"badge\"`) : nom complet en `text-xs font-medium` : partout où le nom du type est écrit (listes, tableaux, options d'un choix de type) — jamais une pastille suivie du nom. Tout affichage d'un type passe par le composant métier `HourTypeDot` ; seul l'aperçu d'une couleur pas encore attribuée emploie `CategoryDot` directement. Couleur : une clé de la **série catégorielle** (8 couleurs, variantes ci-dessous, jetons `--category-<clé>` déclarés pour les thèmes clair et sombre dans `index.css`, utilitaires `bg-category-<clé>` ; code en `--category-foreground`) ou une couleur personnalisée `#rrggbb`, même valeur dans les deux thèmes. Toute autre valeur rend une marque neutre : la valeur brute n'est jamais injectée sans respecter le motif hexadécimal (`categoryColorValue`). La série est calibrée (luminance ≈ 0,215) pour que la couleur pleine (la bordure) tienne 3:1 contre la carte et contre sa propre teinte. Accessibilité de la pastille : `role=\"img\"`, étiquette accessible et infobulle (`Tooltip`) = nom complet ; dans une légende, où le nom est écrit à côté, `decorative` la masque (`aria-hidden`). Contrastes calculés par `__tests__/categoryColorContrast.test.ts`, dans les deux thèmes. La liste des clés est `HOUR_TYPE_COLORS` (`@timepick/shared`), recopiée dans le CHECK de `hour_types.color`.",
  variants: [
    { name: 'blue', description: 'Bleu — `--category-blue`', cssHint: 'clair 214.6 60% 54.6% · sombre 214.6 51% 54.3%' },
    { name: 'amber', description: 'Ambre — `--category-amber`', cssHint: 'clair 39.1 66.7% 39% · sombre 39.1 56.7% 40.5%' },
    { name: 'green', description: 'Vert — `--category-green`', cssHint: 'clair 142.9 34.7% 41.4% · sombre 142.9 29.5% 42.6%' },
    { name: 'rose', description: 'Rose — `--category-rose`', cssHint: 'clair 343.1 59.1% 57.8% · sombre 343.1 50.2% 57.5%' },
    { name: 'violet', description: 'Violet — `--category-violet`', cssHint: 'clair 256 49.5% 62.6% · sombre 256 42.1% 61.2%' },
    { name: 'teal', description: 'Turquoise — `--category-teal`', cssHint: 'clair 180 45.2% 37.9% · sombre 180 38.4% 39.5%' },
    { name: 'orange', description: 'Orange — `--category-orange`', cssHint: 'clair 22.4 70.8% 46.6% · sombre 22.4 60.2% 47.7%' },
    { name: 'slate', description: 'Ardoise — `--category-slate`', cssHint: 'clair 212.5 10.1% 51% · sombre 212.5 8.6% 50.9%' },
  ],
  sizes: [],
  extraAxes: [
    {
      name: 'shape',
      description: 'Forme de la marque, choisie par la surface : le nom du type est-il écrit ?',
      items: [
        {
          name: 'dot',
          description: 'Pastille à code, même habillage que le badge (défaut)',
          whenToUse:
            "Surface compacte où le nom n'est pas écrit (bloc de calendrier, cellule de mois), légende qui associe chaque pastille à son nom, aperçu dans le choix de couleur.",
          cssHint: 'h-5 min-w-5 rounded border text-xs font-semibold',
        },
        {
          name: 'badge',
          description: 'Nom complet sur fond teinté de la couleur, bordure de la couleur, texte à l’encre',
          whenToUse: 'Partout où le nom du type est écrit : liste de Mes heures, panneau admin, tableaux, options d’un choix de type.',
          cssHint: 'rounded-md border px-2 py-0.5 text-xs font-medium',
        },
      ],
    },
  ],
  guidelines: [
    {
      rule: 'Nom écrit = badge, jamais une pastille suivie du nom (WCAG 1.4.1 satisfait par le nom, la couleur reste un repère)',
      correct: '<CategoryDot shape="badge" color={type.color} code={type.code} label={type.name} />',
      wrong: '<span className="inline-flex items-center gap-2">\n  <CategoryDot color={type.color} code={type.code} label={type.name} decorative />\n  {type.name}\n</span> // marque redondante',
    },
    {
      rule: 'Pastille seule (surface compacte) : jamais la couleur seule, le code et l’étiquette accessible la doublent ; `decorative` seulement dans une légende, où le nom est écrit à côté',
      correct: '<ul aria-label="Légende des types d\'heures">\n  <li><CategoryDot color="amber" code="A" label="Associatives" decorative />Associatives</li>\n</ul>',
      wrong: '<span className="size-3 rounded-full" style={categoryStyle("blue")} /> // couleur seule, sans code ni nom',
    },
    {
      rule: 'Passer la valeur stockée telle quelle à `color` : la primitive résout clé de série, `#rrggbb` ou neutre ; jamais de `style` de couleur posé à la main',
      correct: '<CategoryDot color={type.color} code={type.code} label={type.name} />',
      wrong: '<CategoryDot color="blue" code="L" label="Lucratives" className="bg-[#5b8fd6]" />',
    },
  ],
  antiPatterns: [
    {
      title: 'Pastille pleine, ou contour sombre',
      description:
        "Une pastille remplie de la couleur, code en 10 px dessus, était illisible et ne se rapprochait pas du badge du même type (recette de la validation des heures, 2027-01-01) ; le contour `ring-foreground/70` donnait un aspect lourd (smoke run de l'Epic 29). La bordure est la couleur elle-même, calibrée à 3:1 : une couleur de série qui ne tient plus 3:1 se corrige dans son jeton.",
    },
    {
      title: 'Nouvelle couleur de catégorie en dur',
      description:
        "Une couleur de série se déclare dans `HOUR_TYPE_COLORS` (`@timepick/shared`), le CHECK d'une migration, les jetons clair et sombre d'`index.css` et cette méta ; le test de contraste la vérifie. Jamais de couleur Tailwind brute ni d'hexadécimal dans un composant.",
    },
  ],
  examples: [
    { label: 'Import', code: 'import { CategoryDot } from "@/components/ui/category-dot"' },
    { label: 'Pastille (bloc de calendrier)', code: '<CategoryDot color="teal" code="F" label="Formation" />' },
    { label: 'Badge (liste, tableau, option)', code: '<CategoryDot shape="badge" color="teal" code="F" label="Formation" />' },
    {
      label: 'Couleur personnalisée et avertissement de lisibilité',
      code: 'customFillContrast("#a1b2c3") // < 3 : le contour se détache peu, avertir sans bloquer\n<CategoryDot color="#a1b2c3" code="G" label="Gris" />',
    },
  ],
}
