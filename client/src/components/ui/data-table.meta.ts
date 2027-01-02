import type { ComponentMeta } from './_meta/types'

export const dataTableMeta: ComponentMeta = {
  name: 'DataTable',
  importPath: '@/components/ui/data-table',
  summary:
    "Tableau de données riche basé sur TanStack Table : tri, recherche, filtres à facettes, visibilité des colonnes, pagination, sélection multiple et barre d'actions groupées. Mode client clé en main (composant DataTable) ou mode serveur en composant les parties génériques exportées.",
  variants: [],
  sizes: [],
  extraAxes: [
    {
      name: 'Parties',
      description:
        "Briques composables autour d'une instance useReactTable. DataTable les assemble pour le mode client ; en mode serveur, on les compose à la main.",
      items: [
        {
          name: 'DataTable',
          description:
            'Racine clé en main (mode client) : barre d\'outils + table + pagination + sélection, tout géré côté client.',
        },
        {
          name: 'DataTableToolbar',
          description:
            'Recherche (`DataTableSearch`) + filtres à facettes + menu Affichage + actions personnalisées.',
        },
        {
          name: 'DataTableSearch',
          description:
            "Champ de recherche avec son unique commande d'effacement, une croix dans le champ (croix native masquée). Jamais de second bouton pour effacer la même recherche.",
        },
        {
          name: 'DataTableColumnHeader',
          description: 'En-tête de colonne triable (croissant / décroissant / masquer).',
        },
        {
          name: 'DataTableFacetedFilter',
          description: 'Filtre multi-sélection par facettes (popover + command + compteurs). Les choix se lisent par leur nom (« Statut : En attente, Envoyée », « Tous » si tout est coché), jamais par un nombre seul, avec une croix dans le filtre pour l\'effacer ; jamais de bouton « Réinitialiser » séparé : la barre d\'outils tient sur une ligne dès que la page en offre la largeur.',
        },
        {
          name: 'DataTableViewOptions',
          description: 'Menu de visibilité des colonnes (masquables uniquement).',
        },
        {
          name: 'DataTablePagination',
          description: 'Lignes par page, page X sur Y, navigation, compteur de sélection.',
        },
        {
          name: 'DataTableBulkActions',
          description:
            "Barre flottante d'actions groupées, visible dès qu'une ligne est sélectionnée. Échap désélectionne, sauf si une fenêtre ou une liste ouverte l'a déjà consommé. Sous 640 px, les actions passent sur leur propre rangée. À la fermeture, le focus revient à la case « tout sélectionner ».",
        },
      ],
    },
  ],
  guidelines: [
    {
      rule: "Effacer se fait là où l'on a saisi : une croix dans le champ de recherche et une dans chaque filtre actif. Jamais de bouton « Réinitialiser » séparé, ni de deuxième commande pour la même action",
      correct:
        '<DataTableToolbar table={table} facetedFilters={filters} />  // chaque champ porte sa croix',
      wrong:
        '<DataTableToolbar table={table} actions={<Button variant="ghost" onClick={reset}>Réinitialiser</Button>} />',
    },
    {
      rule: "Un filtre dit ce qu'il filtre : ses choix par leur nom, « Tous » si tout est coché. Jamais un nombre seul, qui oblige à ouvrir la liste pour comprendre",
      correct: 'Statut : En attente, Envoyée',
      wrong: 'Statut | 2   // ou « 2 sélectionnés »',
    },
    {
      rule: "La barre d'outils tient sur une ligne sur ordinateur et tablette : le filtre est servi en premier, la recherche rétrécit ensuite (180 px au moins), puis la fin des noms se coupe. Sur téléphone, recherche, filtres et actions s'empilent. Mesurer à 1280, 1024, 768 et 390 px, filtres remplis",
      correct:
        '<DataTableToolbar table={table} facetedFilters={filters} actions={actions} />  // largeurs gérées par la barre',
      wrong:
        '<DataTableSearch className="w-[260px]" … />  // largeur fixe : les actions passent à la ligne dès qu\'un filtre est rempli',
    },
    {
      rule: 'Ligne activable (ouvrir un détail) : `onRowClick` pour le clic simple ET un bouton focalisable dans une cellule pour le clavier (la ligne n\'est pas focalisable) ; garder la colonne en `columnHelper.accessor()` pour qu\'elle reste triable',
      correct:
        'columnHelper.accessor("firstName", { cell: ({ row, getValue }) => <Button variant="link" onClick={() => open(row.original)}>{getValue()}</Button> })\n<DataTable … onRowClick={open} />',
      wrong: '<DataTable … onRowClick={open} />  // aucun équivalent clavier',
    },
    {
      rule: 'Colonne de sélection : rendre la `Checkbox` seule, enfant direct de la cellule (en-tête compris). Toute la cellule coche alors la ligne, sans l\'ouvrir : la case de 16 px est trop petite pour un doigt',
      correct: 'cell: ({ row }) => <Checkbox checked={row.getIsSelected()} onCheckedChange={(value) => row.toggleSelected(!!value)} aria-label="…" />',
      wrong: 'cell: ({ row }) => <div><Checkbox … /></div>  // un toucher à côté de la case ouvre la ligne',
    },
    {
      rule: 'Définir les en-têtes triables via DataTableColumnHeader',
      correct:
        'header: ({ column }) => <DataTableColumnHeader column={column} title="E-mail" />',
      wrong: 'header: () => <span onClick={sortHack}>E-mail</span>',
    },
    {
      rule: 'Donner une identité de ligne stable pour fiabiliser la sélection',
      correct: '<DataTable getRowId={(row) => row.id} … />',
      wrong: '<DataTable … />  // sélection indexée, instable au tri / à la pagination',
    },
    {
      rule: "Documenter le libellé d'une colonne via meta.label (menu Affichage)",
      correct: '{ accessorKey: "createdAt", meta: { label: "Inscrit le" } }',
      wrong: '{ accessorKey: "createdAt" }  // affiche l\'id brut « createdAt »',
    },
  ],
  antiPatterns: [
    {
      title: 'Réécrire un <table> manuel pour des données triables / filtrables',
      description:
        "Pour toute liste avec tri, recherche, sélection ou pagination, utiliser DataTable plutôt qu'un tableau HTML codé à la main : la logique TanStack est mutualisée et accessible.",
    },
    {
      title: 'Tout charger côté client sur de gros volumes',
      description:
        "Le composant DataTable clé en main filtre / pagine côté client. Pour de gros jeux de données, composer les parties génériques autour d'un useReactTable en mode manuel (pagination / recherche pilotées par l'API).",
    },
  ],
  examples: [
    {
      label: 'Import',
      code: 'import { DataTable, DataTableColumnHeader } from "@/components/ui/data-table"',
    },
    {
      label: 'Usage client',
      code: '<DataTable columns={columns} data={rows} searchColumnId="email" getRowId={(r) => r.id} />',
    },
    {
      label: 'Filtres à facettes',
      code: '<DataTable … facetedFilters={[{ columnId: "role", title: "Rôle", options: roleOptions }]} />',
    },
    {
      label: 'Actions groupées',
      code: '<DataTable … renderBulkActions={(table) => <DataTableBulkActions table={table} entityName="membre">…</DataTableBulkActions>} />',
    },
  ],
}
