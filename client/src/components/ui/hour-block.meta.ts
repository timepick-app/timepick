import type { ComponentMeta } from './_meta/types'

export const hourBlockMeta: ComponentMeta = {
  name: 'HourBlock',
  importPath: '@/components/ui/hour-block',
  summary:
    "Bloc d'une heure dans le calendrier de Mes heures, rendu dans l'élément de l'événement FullCalendar (`eventContent`) qui garde le rôle, le focus et le clic. Couleur **du type**, jamais une couleur fixe. Le contour de 1 px dit si l'heure compte : **plein** sur fond teinté (15 % de la couleur, la même teinte que `CategoryDot`), **en pointillés** sur fond de carte tant qu'elle attend une validation, **gris** sur fond gris quand elle ne compte pas (refus, absence). Le statut est toujours écrit par l'appelant, avec une icône qui le distingue du titre.",
  variants: [
    { name: 'counted', description: 'Heure qui compte : fond teinté et contour plein de la couleur du type', whenToUse: 'Créneau réalisé ou heure déclarée validée ; sans mention.', cssHint: 'border (couleur du type)' },
    { name: 'pending', description: 'Heure en attente de validation : fond de la carte, contour en pointillés de la couleur du type', whenToUse: 'Déclaration qui ne compte pas encore, avec la mention « En attente ».', cssHint: 'border border-dashed bg-card' },
    { name: 'neutral', description: 'Heure qui ne compte pas : fond `--muted` à 50 %, texte `--muted-foreground`, contour gris', whenToUse: 'Déclaration refusée ou absence, avec la mention « Refusée » ou « Absent ».', cssHint: 'border-border bg-muted/50 text-muted-foreground' },
  ],
  sizes: [],
  guidelines: [
    {
      rule: "Passer la couleur stockée du type (`type.color`) : la primitive résout clé de série, `#rrggbb` ou neutre. Avec un seul type, sa couleur s'applique aussi (jamais de couleur fixe)",
      correct: '<HourBlock kind="counted" color={type.color}>…</HourBlock>',
      wrong: '<HourBlock kind="counted" color="green">…</HourBlock> // couleur fixe, sans rapport avec le type',
    },
    {
      rule: "L'attente, le refus et l'absence se lisent au contour ET à la mention écrite, précédée d'une icône et à l'encre pleine : jamais à la seule couleur, jamais confondue avec le titre saisi par le membre. Le pointillé est réservé à l'attente",
      correct: '<HourBlock kind="neutral" color={type.color}><span>{title}</span><span className="text-foreground"><UserX className="inline size-3" aria-hidden /> Absent</span></HourBlock>',
      wrong: '<HourBlock kind="neutral" color={type.color} className="opacity-50">{title}</HourBlock> // texte atténué, sans mention',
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
        "Les fonds, contours et couleurs de texte des blocs d'heure ne s'écrivent plus en règles `.fc-event` d'`index.css` : seul `HourBlock` les porte, ce qui garde la teinte identique au badge de type et les contrastes vérifiés au même endroit. L'élément FullCalendar reste transparent.",
    },
    {
      title: 'Atténuer une absence par opacité',
      description:
        "Une opacité sur le bloc atténue aussi son texte (le smoke run de l'Epic 29 a mesuré 1,65:1 sur un créneau passé ainsi atténué). L'absence passe par la variante `neutral` : fond neutre, texte `--muted-foreground` ≥ 4,5:1.",
    },
  ],
  examples: [
    { label: 'Import', code: 'import { HourBlock } from "@/components/ui/hour-block"' },
    {
      label: 'Vue mois : horaire de début devant le titre',
      code: '<HourBlock kind="counted" color={type.color} className="items-center">\n  <CategoryDot color={type.color} code={type.code} label={type.name} />\n  <span className="tabular-nums">09:00</span>\n  <span className="min-w-0 flex-1 truncate font-semibold">Heure déclarée</span>\n</HourBlock>',
    },
  ],
}
