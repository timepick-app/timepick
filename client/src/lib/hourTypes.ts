import { fr } from 'date-fns/locale'
import {
  HOUR_TYPE_COLORS,
  type AdminHoursEntryItem,
  type HourType,
  type HourTypeColorKey,
  type MyHoursEntryItem,
} from '@timepick/shared'
import { formatMinutes } from '@/lib/formatMinutes'
import { formatOrgInstant } from '@/lib/orgTime'

/**
 * Seule règle d'affichage du type d'heures (AD-5) : avec un seul type, aucune
 * surface ne montre de choix ni de ventilation (P2).
 */
export function hasSeveralHourTypes(types: readonly HourType[]): boolean {
  return types.length >= 2
}

/** Titre d'une ligne d'heures (calendrier, liste, panneau admin) : l'événement, sinon « Heure déclarée ». */
export function hoursItemTitle(item: { eventName: string | null }): string {
  return item.eventName ?? 'Heure déclarée'
}

/**
 * Trace d'une heure déclarée (spécification § 7.3, AD-8), dans la liste et en
 * tête du formulaire de modification. Côté membre : « Ajoutée par un
 * administrateur le 3 décembre 2026 », jamais de nom, `null` quand la
 * dernière écriture est la sienne. Côté admin : l'auteur de la dernière
 * écriture est nommé, « un compte supprimé » s'il n'existe plus.
 */
export function hourEntryTrace(item: MyHoursEntryItem | AdminHoursEntryItem): string | null {
  const change =
    'lastChange' in item
      ? { ...item.lastChange, who: item.lastChange.by ? [item.lastChange.by.firstName, item.lastChange.by.lastName].filter(Boolean).join(' ') : 'un compte supprimé' }
      : item.changedByAdmin && { ...item.changedByAdmin, who: 'un administrateur' }
  if (!change) return null
  const verb = change.kind === 'created' ? 'Ajoutée' : 'Modifiée'
  return `${verb} par ${change.who} le ${formatOrgInstant(change.at, 'd MMMM yyyy', { locale: fr })}`
}

/**
 * Annonce chiffrée d'un reclassement (FR91, spécification § 7.8) :
 * « 18h réalisées passeront du type Lucratives au type Associatives, dans tous
 * les exercices. » Singulier sous 2h (« 1h30 réalisée passera du type … »).
 * Le mot « type » porte les noms : aucune élision à deviner (« d'Heures »).
 */
export function reclassificationMessage(minutes: number, fromName: string, toName: string): string {
  const [realized, will] = minutes < 120 ? ['réalisée', 'passera'] : ['réalisées', 'passeront']
  return `${formatMinutes(minutes)} ${realized} ${will} du type ${fromName} au type ${toName}, dans tous les exercices.`
}

/**
 * Description de la confirmation de suppression (spécification § 7.3) :
 * « La déclaration du 12 juin (2h, Associatives) sera retirée de vos heures. » ;
 * côté admin, « … des heures de Camille Martin. ». Sujet : la déclaration, au
 * singulier quelle que soit la durée. Type nommé seulement à partir de deux types.
 */
export function hourEntryRemovalText(
  item: { durationMinutes: number; hourTypeId: string; startTime: string },
  types: readonly HourType[],
  ownerName: string | null,
): string {
  const type = hasSeveralHourTypes(types) ? types.find((t) => t.id === item.hourTypeId) : undefined
  const day = formatOrgInstant(item.startTime, 'd MMMM', { locale: fr })
  const from = ownerName ? `des heures de ${ownerName}` : 'de vos heures'
  return `La déclaration du ${day} (${formatMinutes(item.durationMinutes)}${type ? `, ${type.name}` : ''}) sera retirée ${from}.`
}

/** Repli quand aucun caractère du nom n'est libre : A–Z, 0–9, puis AA–ZZ. */
const FALLBACK_CODES = [
  ...Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)),
  ...Array.from({ length: 10 }, (_, i) => String(i)),
  ...Array.from({ length: 26 * 26 }, (_, i) => String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26))),
]

/**
 * Code court proposé pour un nom (AD-12), unique sans casse parmi `takenCodes` :
 * chaque lettre ou chiffre du nom en majuscule, dans l'ordre (l'initiale, puis
 * la lettre suivante…), puis l'initiale suivie de chaque caractère suivant,
 * puis le repli. Même règle que le remplissage de la migration 051.
 */
export function suggestHourTypeCode(name: string, takenCodes: readonly string[]): string {
  // Nom pas encore saisi : rien à proposer (le repli ne sert qu'à un nom sans lettre ni chiffre).
  if (!name.trim()) return ''
  const taken = new Set(takenCodes.map((code) => code.trim().toLowerCase()))
  const chars = [...name.trim()]
    .filter((char) => /^[\p{L}\p{N}]$/u.test(char))
    .map((char) => {
      const upper = char.toUpperCase()
      return upper.length === 1 ? upper : char
    })
  const candidates = [...chars, ...chars.slice(1).map((char) => chars[0] + char), ...FALLBACK_CODES]
  return candidates.find((candidate) => !taken.has(candidate.toLowerCase())) ?? ''
}

/** Première couleur de la série qu'aucun type n'utilise, sinon la première. */
export function firstFreeHourTypeColor(types: readonly HourType[]): HourTypeColorKey {
  const used = new Set<string>(types.map((type) => type.color))
  return HOUR_TYPE_COLORS.find((color) => !used.has(color)) ?? HOUR_TYPE_COLORS[0]
}
