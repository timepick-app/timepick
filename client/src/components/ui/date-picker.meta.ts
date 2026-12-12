import type { ComponentMeta } from './_meta/types'

export const datePickerMeta: ComponentMeta = {
  name: 'DatePicker',
  importPath: '@/components/ui/date-picker',
  summary:
    'Sélecteur de date (modèle shadcn-admin) : `Button` outline + `Popover` + `Calendar` (react-day-picker v9, grille dans le fuseau de l\'organisation). Contrôlé via `value: OrgDay | null` + `onChange(day)` : un jour civil de l\'organisation (`YYYY-MM-DD`, `@/lib/orgTime`), jamais un `Date` du navigateur. Le déclencheur affiche le jour formaté en français (`d MMMM yyyy`, locale fr) ou le `placeholder`. Bornes incluses via `minDate`/`maxDate` (`OrgDay` ; jours hors plage désactivés dans la grille). `captionLayout="dropdown"` active les sélecteurs mois/année. Remplace les `<input type="date">` natifs (cohérence visuelle, focus shadcn, navigation mois/année, locale fr). Pour une date + heure, utiliser `DateTimePicker` ; pour une heure seule, `TimePicker`.',
  variants: [],
  sizes: [],
  guidelines: [
    {
      rule: 'Composant CONTRÔLÉ : fournir `value` (`OrgDay | null`) ET `onChange`. L\'état du formulaire est l\'`OrgDay` lui-même : aucune conversion par `Date`, `new Date(\'YYYY-MM-DD\')` ou méthode locale',
      correct:
        '<DatePicker value={form.date} onChange={(day) => setForm({ ...form, date: day })} /> // form.date : OrgDay | null',
      wrong:
        '<DatePicker value={new Date(form.date)} onChange={(d) => setForm({ ...form, date: d.toISOString().slice(0, 10) })} /> // jour d\'UTC, pas de l\'organisation',
    },
    {
      rule: 'Pour contraindre la plage (ex. date de fin >= date de début, ouverture future), passer `minDate`/`maxDate` (`OrgDay`, bornes incluses) plutôt que de valider après coup',
      correct: '<DatePicker value={endDate} onChange={setEndDate} minDate={startDate ?? undefined} />',
      wrong: '<DatePicker value={endDate} onChange={setEndDate} /> // l\'utilisateur peut choisir une fin avant le début',
    },
    {
      rule: 'Associer un `<Label htmlFor="x">` au déclencheur via `id="x"` (a11y, comme un champ de formulaire)',
      correct: '<Label htmlFor="open-date">Date</Label>\n<DatePicker id="open-date" value={d} onChange={setD} />',
      wrong: '<span>Date</span>\n<DatePicker value={d} onChange={setD} /> // déclencheur orphelin pour les lecteurs d\'écran',
    },
    {
      rule: "`aria-invalid` vrai pose la bordure d'erreur du Design System (`border-destructive`, anneau de focus `ring-destructive`) : le champ fautif se voit, et son message E1 lui est rattaché par `aria-describedby`",
      correct: '<DatePicker id="day" value={day} onChange={setDay} aria-invalid={!!dayError} aria-describedby={dayError ? "day-error" : undefined} />',
      wrong: '<DatePicker … className="border-destructive" /> // style posé à la main, sans aria-invalid : invisible aux technologies d\'assistance',
    },
  ],
  antiPatterns: [
    {
      title: 'Conserver un `<input type="date">` natif',
      description:
        'Un `<input type="date">` natif rend une UI dépendante du navigateur/OS, n\'expose pas le focus ring shadcn et offre une navigation mois/année pauvre. Utiliser `DatePicker` pour une date, `DateTimePicker` pour une date+heure.',
    },
    {
      title: 'Reconstruire un Popover + Calendar à la main',
      description:
        'Réassembler `Popover` + `Calendar` + `Button` dans une feature duplique la logique de formatage/ouverture/sélection et désynchronise le rendu si le DS évolue. Importer `DatePicker`.',
    },
  ],
  examples: [
    {
      label: 'Import',
      code: 'import { DatePicker } from "@/components/ui/date-picker"\nimport type { OrgDay } from "@/lib/orgTime"',
    },
    {
      label: 'Bornes d\'exercice, fin >= début (ExerciseFormDialog)',
      code: `<div className="space-y-2">
  <Label htmlFor="exercise-ends-on">Fin (incluse)</Label>
  <DatePicker
    id="exercise-ends-on"
    value={endsOn}
    onChange={setEndsOn}
    minDate={startsOn ?? undefined}
    captionLayout="dropdown"
    aria-invalid={endBeforeStart || undefined}
  />
</div>`,
    },
  ],
}
