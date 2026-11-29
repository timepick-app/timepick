import type { ComponentMeta } from './_meta/types'

export const dateTimePickerMeta: ComponentMeta = {
  name: 'DateTimePicker',
  importPath: '@/components/ui/date-time-picker',
  summary:
    'Variante combinée date + heure dans un SEUL popover (modèle shadcn officiel `date-picker-time`) : `Button` outline + `Popover` contenant `Calendar` puis, sous une bordure, un `TimePicker`. Contrôlé via `value: OrgDayTime | null` + `onChange(value)` : jour civil (`OrgDay`) + heure murale `HH:mm` de l\'organisation (`@/lib/orgTime`, AD-6), jamais un `Date` du navigateur. Le déclencheur affiche `d MMMM yyyy à HH:mm` (locale fr). Changer la date préserve l\'heure et inversement. `minDate` (`OrgDay`) désactive les jours antérieurs. La conversion en instant ISO revient au formulaire, par `orgInstantOf` seulement. Remplace les `<input type="datetime-local">` natifs (ex. date d\'ouverture des inscriptions `opensAt`). Pour une date seule, utiliser `DatePicker`.',
  variants: [],
  sizes: [],
  guidelines: [
    {
      rule: 'Contrôlé via `value` (`OrgDayTime | null`) + `onChange`. L\'état du formulaire garde le jour et l\'heure saisis ; l\'instant envoyé à l\'API sort de `orgInstantOf(day, time)`, dont l\'erreur « heure inexistante » s\'affiche sous le champ et bloque l\'envoi',
      correct:
        'const result = form.opensAt ? orgInstantOf(form.opensAt.day, form.opensAt.time) : null\n<DateTimePicker value={form.opensAt} onChange={(v) => setForm({ ...form, opensAt: v })} />',
      wrong:
        '<DateTimePicker value={new Date(form.opensAt)} onChange={(d) => setForm({ ...form, opensAt: d.toISOString() })} /> // heure lue dans le fuseau du navigateur',
    },
    {
      rule: 'En modification, renvoyer l\'instant d\'origine quand le champ n\'a pas été touché : ne pas reconvertir une saisie identique à la valeur initiale',
      correct: 'const untouched = form.opensAt?.day === initial.opensAt?.day && form.opensAt?.time === initial.opensAt?.time\nconst opensAt = untouched ? event.opensAt : orgInstantOf(form.opensAt.day, form.opensAt.time)',
      wrong: 'const opensAt = orgInstantOf(form.opensAt.day, form.opensAt.time) // reconvertit à chaque enregistrement',
    },
    {
      rule: 'Empêcher une date passée avec `minDate={orgToday()}` plutôt qu\'un `min` natif (le backend doit aussi valider)',
      correct: '<DateTimePicker value={v} onChange={setV} minDate={orgToday()} />',
      wrong: '<DateTimePicker value={v} onChange={setV} /> // une date d\'ouverture dans le passé devient sélectionnable',
    },
  ],
  antiPatterns: [
    {
      title: 'Conserver un `<input type="datetime-local">` natif',
      description:
        'Le champ datetime-local natif rend une UI dépendante du navigateur/OS sans focus ring DS ni locale française. Utiliser `DateTimePicker` pour une date+heure (ex. `opensAt`).',
    },
    {
      title: 'Empiler un DatePicker et un champ heure séparés pour une même valeur datetime',
      description:
        'Pour une valeur date+heure unique (un instant), `DateTimePicker` regroupe les deux dans un seul popover et garantit la cohérence (changer la date n\'efface pas l\'heure). Réserver `DatePicker` + `TimePicker` séparés aux cas où date et heure sont des champs distincts (ex. créneau : date de début / heure de début).',
    },
  ],
  examples: [
    {
      label: 'Import',
      code: 'import { DateTimePicker } from "@/components/ui/date-time-picker"\nimport { orgInstantOf, orgToday, type OrgDayTime } from "@/lib/orgTime"',
    },
    {
      label: 'Date d\'ouverture des inscriptions (EventForm)',
      code: `<DateTimePicker
  id="opensAt"
  value={formData.opensAt}
  onChange={(value) => setFormData((prev) => ({ ...prev, opensAt: value }))}
  minDate={orgToday()}
  disabled={!isScheduled}
  aria-label="Date et heure d'ouverture des inscriptions"
/>`,
    },
  ],
}
