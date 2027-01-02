import type { ComponentMeta } from './_meta/types'

export const comboboxMeta: ComponentMeta = {
  name: 'Combobox',
  importPath: '@/components/ui/combobox',
  summary:
    "Liste déroulante avec recherche, choix unique, pour une liste longue (fuseaux, membres, événements). Déclencheur `Button` outline `role=\"combobox\"` + `Popover` (largeur calée sur le déclencheur) + `cmdk` : champ de recherche, options groupées (`group`, groupes dans l'ordre de leur première option), texte des options jamais coupé (il passe à la ligne), coche ✓ à DROITE de l'option choisie, valeur choisie dans la couleur normale du texte et texte d'invite en gris (même règle que `Select`), état vide « Aucun résultat. » (`emptyText` pour un texte propre au domaine). Contrôlée via `value` + `onChange(value)`. Le filtrage ignore la casse ET les accents (« evenement » trouve « Événement ») et classe les résultats : début du libellé, puis début d'un mot (« tok » met Asia/Tokyo en tête), puis sous-chaîne ailleurs, puis tous les mots tapés dans un autre ordre (« martin alice » trouve « Alice Martin ») ; une option qui ne contient pas chaque mot est écartée ; à rang égal, l'ordre de la liste est conservé. Accessibilité : `id` pour le `<Label htmlFor>`, `aria-describedby` / `aria-invalid` pour l'aide et l'erreur du champ, `searchLabel` nomme le champ de recherche ; flèches pour parcourir, Entrée pour choisir, Échap pour fermer, le focus revient sur le déclencheur. Dans un `Dialog` ou un `Sheet`, la liste est portée DANS la modale (comme `TimePicker`) : molette et défilement au doigt fonctionnent malgré le verrou de défilement.",
  variants: [],
  sizes: [
    { name: 'default', description: 'Défaut — champ de formulaire, de dialog, de sheet ou filtre de page', cssHint: 'h-9' },
    { name: 'sm', description: "Tier compact — barre d'outils de data-table uniquement", cssHint: 'h-8' },
  ],
  guidelines: [
    {
      rule: "Rattacher la combobox à son `<Label>` par `id`, et son aide ou son erreur par `aria-describedby` (R9) ; `aria-invalid` signale l'erreur",
      correct:
        '<Label htmlFor="org-timezone">Fuseau horaire</Label>\n<Combobox id="org-timezone" options={options} value={tz} onChange={setTz} placeholder="Choisir un fuseau" searchLabel="Rechercher un fuseau" aria-invalid={!!error} aria-describedby={error ? "org-timezone-error" : undefined} />\n{error && <p id="org-timezone-error" className="text-xs text-destructive" role="alert">{error}</p>}',
      wrong:
        '<Label>Fuseau horaire</Label>\n<Combobox options={options} value={tz} onChange={setTz} … /> // ni id ni htmlFor : déclencheur sans nom accessible',
    },
    {
      rule: "Homonymes possibles (membres) : un second texte `description` (ex. e-mail) sous le libellé de l'option et à côté de la valeur choisie, inclus dans la recherche",
      correct: 'const options = users.map((u) => ({ value: u.id, label: fullName(u), description: u.email }))',
      wrong: 'const options = users.map((u) => ({ value: u.id, label: u.firstName })) // deux « Admin » indiscernables',
    },
    {
      rule: "Grouper par la propriété `group` des options, déjà ordonnées par l'appelant ; un groupe dont aucune option ne correspond à la recherche disparaît",
      correct:
        'const options = events.map((e) => ({ value: e.id, label: e.name, group: e.past ? "Passés" : "En cours et à venir" }))',
      wrong: '// Titres de groupe glissés comme fausses options\n[{ value: "h1", label: "— Passés —" }, …]',
    },
    {
      rule: "Taille : `default` (h-9) partout, `size=\"sm\"` (h-8) seulement dans une barre d'outils de data-table (charte des tailles § 3.4)",
      correct: '<Combobox size="sm" … /> {/* barre de filtres d\'une DataTable */}',
      wrong: '<Combobox size="sm" … /> {/* champ d\'un dialog : un champ n\'est jamais compact */}',
    },
    {
      rule: "`aria-invalid` vrai pose la bordure d'erreur du Design System (`border-destructive`, anneau de focus `ring-destructive`) : le champ fautif se voit, et son message E1 lui est rattaché par `aria-describedby`",
      correct: '<Combobox id="event" … aria-invalid={!!eventError} aria-describedby={eventError ? "event-error" : undefined} />',
      wrong: '<Combobox … className="border-destructive" /> // style posé à la main, sans aria-invalid : invisible aux technologies d\'assistance',
    },
    {
      rule: "Gestionnaires de mots de passe : le champ de recherche (`CommandInput`, commun à `Combobox` et au filtre à facettes) porte `noPasswordManager` (`@/lib/passwordManagers`, règle générale : voir `Input`). Ne pas le retirer ni changer le `name` qu'il pose : un texte d'invite contenant « e-mail » suffit à faire passer le champ pour une connexion, et le menu de l'extension recouvre la liste",
      correct: '<CommandInput placeholder="Rechercher par nom ou e-mail…" /> // indices posés par la primitive',
      wrong: '<CommandInput name="member-email" placeholder="Rechercher par nom ou e-mail…" /> // pris pour un champ de connexion',
    },
  ],
  antiPatterns: [
    {
      title: 'Recomposer Popover + `cmdk` dans une feature',
      description:
        "Une seconde copie du patron dérive (filtre sans accents, liste hors de la modale, coche à gauche). Importer `Combobox` ; un besoin qu'elle ne couvre pas s'ajoute à la primitive et à ce `.meta.ts`.",
    },
    {
      title: 'Utiliser la combobox pour un choix multiple',
      description:
        "Elle choisit une seule valeur. Le filtre à choix multiple d'une table est `DataTableFacetedFilter` (data-table), qui reste distinct.",
    },
    {
      title: 'Combobox pour une liste courte',
      description:
        'Sous une dizaine d\'options sans besoin de recherche, `Select` suffit : la recherche ajoute un geste sans rien faire gagner. Exception : un filtre voisin de même rôle déjà en Combobox (filtres Événement et Type de Mes heures) — deux déclencheurs différents côte à côte se lisent comme deux natures de contrôle ; les deux filtres prennent alors la Combobox.',
    },
  ],
  examples: [
    {
      label: 'Import',
      code: 'import { Combobox, type ComboboxOption } from "@/components/ui/combobox"',
    },
    {
      label: 'Fuseau horaire (TimezoneCombobox)',
      code: `<Combobox
  id="org-timezone"
  options={timezones.map((t) => ({ value: t.id, label: timezoneLabel(t) }))}
  value={value}
  onChange={onChange}
  placeholder={value} // identifiant brut affiché tant que la liste n'est pas chargée
  searchLabel="Rechercher un fuseau"
  emptyText="Aucun fuseau ne correspond à cette recherche."
/>`,
    },
  ],
}
