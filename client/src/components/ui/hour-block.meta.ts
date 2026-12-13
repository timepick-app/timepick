import type { ComponentMeta } from './_meta/types'

export const hourBlockMeta: ComponentMeta = {
  name: 'HourBlock',
  importPath: '@/components/ui/hour-block',
  summary:
    "Bloc d'une heure dans le calendrier de Mes heures, rendu dans l'élément de l'événement FullCalendar (`eventContent`) qui garde le rôle, le focus et le clic. Couleur **du type**, jamais une couleur fixe : fond teinté du type (15 % de sa couleur sur la carte, la même teinte que le badge de type de `CategoryDot`) et filet gauche de 3 px de la couleur du type — **plein** pour un créneau réalisé, **en pointillés** pour une heure déclarée. Une absence est neutre : fond `--muted` à 50 %, texte `--muted-foreground`, filet gris plein, mention « Absent » écrite par l'appelant, aucune opacité sur le texte. Le contenu (pastille à code en multi-types, horaire, titre, « Absent ») est fourni par l'appelant ; le bloc remplit la hauteur de l'événement. Contrastes calculés (texte ≥ 4,5:1 sur chaque fond, filet ≥ 3:1 sur la carte et sur la teinte) par `__tests__/categoryColorContrast.test.ts`.",
  variants: [
    { name: 'booking', description: 'Créneau réalisé : teinte du type, filet gauche plein de la couleur du type', whenToUse: "Vue Mes heures : créneau réellement réalisé (réservation effectuée), dont l'origine est un créneau de l'événement.", cssHint: 'border-l-[3px] border-solid' },
    { name: 'entry', description: 'Heure déclarée : même teinte, filet gauche en pointillés', whenToUse: "Vue Mes heures : heure déclarée à la main par le membre (saisie), pas issue d'un créneau.", cssHint: 'border-l-[3px] border-dashed' },
    { name: 'absent', description: 'Absence : fond `--muted` à 50 %, texte `--muted-foreground`, filet gris plein', whenToUse: "Vue Mes heures : le membre était inscrit mais absent ; neutre, avec la mention « Absent » écrite par l'appelant.", cssHint: 'bg-muted/50 text-muted-foreground' },
  ],
  sizes: [],
  guidelines: [
    {
      rule: "Passer la couleur stockée du type (`type.color`) : la primitive résout clé de série, `#rrggbb` ou neutre. Avec un seul type, sa couleur s'applique aussi (jamais de couleur fixe)",
      correct: '<HourBlock kind="booking" color={type.color}>…</HourBlock>',
      wrong: '<HourBlock kind="booking" color="green">…</HourBlock> // couleur fixe, sans rapport avec le type',
    },
    {
      rule: "L'origine (créneau ou heure déclarée) se lit au filet, l'absence au fond neutre ET à la mention « Absent » écrite : jamais à la seule couleur",
      correct: '<HourBlock kind="absent" color={type.color}><span>{title}</span><span>Absent</span></HourBlock>',
      wrong: '<HourBlock kind="absent" color={type.color} className="opacity-50">{title}</HourBlock> // texte atténué, sans mention',
    },
    {
      rule: "Le bloc est purement visuel : rôle (`button` pour une heure déclarée, `link` pour un créneau), focus et clic restent sur l'élément de l'événement du calendrier",
      correct: "eventDidMount={({ el }) => el.setAttribute('role', 'button')}\neventContent={(arg) => <HourBlock …>…</HourBlock>}",
      wrong: '<HourBlock role="button" tabIndex={0} onClick={…}>… // second élément focalisable dans l\'événement',
    },
  ],
  antiPatterns: [
    {
      title: 'Colorer le bloc en CSS à part',
      description:
        "Les fonds, filets et couleurs de texte des blocs d'heure ne s'écrivent plus en règles `.fc-event` d'`index.css` : seul `HourBlock` les porte, ce qui garde la teinte identique au badge de type et les contrastes vérifiés au même endroit. L'élément FullCalendar reste transparent.",
    },
    {
      title: 'Atténuer une absence par opacité',
      description:
        "Une opacité sur le bloc atténue aussi son texte (le smoke run de l'Epic 29 a mesuré 1,65:1 sur un créneau passé ainsi atténué). L'absence passe par la variante `absent` : fond neutre, texte `--muted-foreground` ≥ 4,5:1.",
    },
  ],
  examples: [
    { label: 'Import', code: 'import { HourBlock } from "@/components/ui/hour-block"' },
    {
      label: 'Vue mois : horaire de début devant le titre',
      code: '<HourBlock kind="entry" color={type.color} className="items-center">\n  <CategoryDot color={type.color} code={type.code} label={type.name} />\n  <span className="tabular-nums">09:00</span>\n  <span className="min-w-0 flex-1 truncate font-semibold">Heure déclarée</span>\n</HourBlock>',
    },
  ],
}
