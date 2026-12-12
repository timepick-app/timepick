import type { ComponentMeta } from './_meta/types'

export const radioGroupMeta: ComponentMeta = {
  name: 'RadioGroup',
  importPath: '@/components/ui/radio-group',
  summary:
    'Groupe de boutons radio mutuellement exclusifs basé sur Radix UI (`@radix-ui/react-radio-group`). Deux sous-composants exportés : `RadioGroup` (conteneur `grid gap-2.5`, contrôlé via `value` + `onValueChange`) et `RadioGroupItem` (cercle `size-4 rounded-full border border-muted-foreground`, indicateur `<Circle>` rempli `fill-primary` à la sélection). Bordure en `--muted-foreground` (#71717a) : 4,83:1 sur blanc, au-dessus du seuil de 3:1 des composants d\'interface (WCAG 1.4.11), contre 1,27:1 avec l\'ancien `border-input`. Désactivé, le cercle est atténué à 50 % et reste visible (1,98:1 en clair, 2,69:1 en sombre, calculés). La bordure reste `border-muted-foreground` même à l\'état sélectionné (pas de `border-primary`) — seul l\'indicateur central signale le choix. Focus shadcn (`focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]`). Navigation clavier intégrée (flèches). À utiliser pour un choix unique parmi 2 à ~5 options visibles simultanément (rôle utilisateur, type d\'événement) ; au-delà, préférer `<Select>`.',
  variants: [],
  sizes: [],
  guidelines: [
    {
      rule: 'Associer chaque `<RadioGroupItem id="...">` à un `<label htmlFor="...">` enveloppant texte + item, et fournir `value`/`onValueChange` sur le `<RadioGroup>`',
      correct:
        '<RadioGroup value={role} onValueChange={(v) => setRole(v as "user" | "admin")}>\n  <label htmlFor="role-user" className="flex items-center gap-2 cursor-pointer">\n    <RadioGroupItem value="user" id="role-user" />\n    Membre\n  </label>\n  <label htmlFor="role-admin" className="flex items-center gap-2 cursor-pointer">\n    <RadioGroupItem value="admin" id="role-admin" />\n    Administrateur\n  </label>\n</RadioGroup>',
      wrong:
        '<RadioGroup>\n  <RadioGroupItem value="user" /> Membre\n  <RadioGroupItem value="admin" /> Administrateur\n</RadioGroup> // ni value/onValueChange, ni labels associés',
    },
    {
      rule: 'Désactivé : `disabled` sur le `RadioGroup`, et n\'atténuer que le texte du libellé, jamais le `RadioGroupItem` une seconde fois (son `disabled:opacity-50` s\'y ajouterait : 25 %, cercle invisible)',
      correct:
        '<label htmlFor="t-a" className="flex items-center gap-2 text-sm cursor-not-allowed">\n  <RadioGroupItem value="a" id="t-a" />\n  <span className="opacity-50">Associatives</span>\n</label>',
      wrong:
        '<label htmlFor="t-a" className="flex items-center gap-2 text-sm opacity-50">\n  <RadioGroupItem value="a" id="t-a" /> Associatives\n</label> // cercle atténué deux fois',
    },
  ],
  antiPatterns: [
    {
      title: 'Utiliser des `<input type="radio">` natifs au lieu de `<RadioGroup>` + `<RadioGroupItem>`',
      description:
        'Les `<input type="radio">` natifs imposent une gestion manuelle de l\'attribut `name` partagé, rendent une UI OS-dépendante, n\'exposent pas le focus ring TimePick ni l\'indicateur `fill-primary`, et n\'offrent pas la navigation clavier Radix. Toujours importer `RadioGroup`/`RadioGroupItem` depuis `@/components/ui/radio-group` (cf. `UserModal`).',
    },
    {
      title: 'Surcharger la bordure en `border-primary` à la sélection',
      description:
        'Le design system conserve volontairement `border-muted-foreground` sur le `RadioGroupItem` même sélectionné — c\'est l\'indicateur central rempli (`<Circle fill-primary>`) qui signale le choix, pas la bordure. Ajouter `data-[state=checked]:border-primary` via `className` désynchronise le radio des autres primitives et crée une double convention.',
    },
  ],
  examples: [
    {
      label: 'Import',
      code: 'import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"',
    },
    {
      label: 'Choix de rôle (contrôlé, avec labels)',
      code: `<RadioGroup value={role} onValueChange={(v) => setRole(v as "user" | "admin")}>
  <label htmlFor="role-user" className="flex items-center gap-2 cursor-pointer">
    <RadioGroupItem value="user" id="role-user" />
    <span className="text-sm">Membre</span>
  </label>
  <label htmlFor="role-admin" className="flex items-center gap-2 cursor-pointer">
    <RadioGroupItem value="admin" id="role-admin" />
    <span className="text-sm">Administrateur</span>
  </label>
</RadioGroup>`,
    },
  ],
}
