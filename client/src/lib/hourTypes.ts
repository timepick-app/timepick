import { fr } from 'date-fns/locale'
import {
  HOUR_TYPE_COLORS,
  type AdminHoursEntryItem,
  type AdminHoursItem,
  type HourEntriesValidationResult,
  type HourEntryStatus,
  type HourType,
  type HourTypeColorKey,
  type MyHoursEntryItem,
  type MyHoursItem,
} from '@timepick/shared'
import { formatFullName } from '@/lib/formatFullName'
import { formatMinutes } from '@/lib/formatMinutes'
import { formatOrgInstant, formatOrgTime, orgDayOf, orgSlotDays, orgToday } from '@/lib/orgTime'
import { ofName } from '@/lib/ofName'

/** Statuts d'une heure déclarée, dans l'ordre où un administrateur les traite. */
export const HOUR_ENTRY_STATUS_LABELS: Record<HourEntryStatus, string> = {
  pending: 'En attente',
  rejected: 'Refusée',
  validated: 'Validée',
}

/**
 * Seule règle d'affichage du type d'heures (AD-5) : avec un seul type, aucune
 * surface ne montre de choix ni de ventilation (P2).
 */
export function hasSeveralHourTypes(types: readonly HourType[]): boolean {
  return types.length >= 2
}

/**
 * Titre d'une ligne d'heures (calendrier, liste, panneau admin) : l'événement,
 * sinon le commentaire de la déclaration, sinon aucun. Seul le calendrier écrit
 * alors « Heure déclarée » : les listes portent déjà la pastille « Déclaration ».
 */
export function hoursItemTitle(item: MyHoursItem | AdminHoursItem): string | null {
  return item.eventName ?? (item.source === 'entry' ? item.comment : null)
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
 * Jour et horaires d'une heure dans une phrase : « 12 juin, 10:00–12:00 ».
 * Année écrite quand ce n'est pas l'année en cours ; fin un autre jour
 * (passage de minuit) : le jour de fin est écrit.
 */
export function hourSpanText({ startTime, endTime }: { startTime: string; endTime: string }): string {
  const day = (iso: string) =>
    formatOrgInstant(iso, orgDayOf(iso).slice(0, 4) === orgToday().slice(0, 4) ? 'd MMMM' : 'd MMMM yyyy', { locale: fr })
  const end =
    orgSlotDays(startTime, endTime).last === orgDayOf(startTime)
      ? formatOrgTime(endTime)
      : `${day(endTime)} ${formatOrgTime(endTime)}`
  return `${day(startTime)}, ${formatOrgTime(startTime)}–${end}`
}

/**
 * Motif d'une validation impossible, après `subject` (« Alice Martin, 2 janvier,
 * 10:00–12:00 : ») ; l'heure en conflit est nommée dans la phrase. Le titre ou
 * l'écran dit déjà que la déclaration n'a pas été validée.
 */
export function validationFailureText({ message, conflict }: Pick<HourEntriesValidationResult['failures'][number], 'message' | 'conflict'>, subject?: string): string {
  if (!conflict) return subject ? `${subject} : ${message}` : message
  const other = conflict.status === 'pending' ? 'une autre heure en attente de validation' : 'une heure déjà comptée'
  return `${subject ? `${subject} :` : 'Elle'} chevauche ${other}, le ${hourSpanText(conflict)}${conflict.eventName ? ` (${conflict.eventName})` : ''}. Corrigez l'une des deux, ou refusez celle qui est en trop.`
}

/** Durée, et type à partir de deux types : « 2h, Associatives ». */
function hourAmountText(item: { durationMinutes: number; hourTypeId: string }, types: readonly HourType[]): string {
  const type = hasSeveralHourTypes(types) ? types.find((t) => t.id === item.hourTypeId) : undefined
  return `${formatMinutes(item.durationMinutes)}${type ? `, ${type.name}` : ''}`
}

/**
 * Dernière décision d'un administrateur. Côté admin, il est nommé :
 * « Refusée par Jean Admin le 3 décembre 2026 ». Côté membre, un refus
 * seulement, sans nom (AD-8) : une heure validée n'a rien de particulier.
 * `null` aussi pour une heure en attente, ou validée d'office.
 */
export function hourEntryReviewText(item: MyHoursEntryItem | AdminHoursEntryItem): string | null {
  const { status } = item
  if (!('review' in item)) {
    if (status !== 'rejected' || !item.reviewedAt) return null
    return `Refusée par un administrateur le ${formatOrgInstant(item.reviewedAt, 'd MMMM yyyy', { locale: fr })}`
  }
  const { review } = item
  if (!review) return null
  const who = review.by ? formatFullName(review.by.firstName, review.by.lastName) : 'un compte supprimé'
  return `${status === 'rejected' ? 'Refusée' : 'Validée'} par ${who} le ${formatOrgInstant(review.at, 'd MMMM yyyy', { locale: fr })}`
}

/** Description du refus d'une déclaration : ce qu'il change, et ce que le membre en verra. */
export function hourEntryRejectionText(item: AdminHoursEntryItem, types: readonly HourType[], ownerName: string): string {
  const effect = item.status === 'validated' ? 'sera retirée des' : "n'entrera pas dans les"
  return `La déclaration du ${hourSpanText(item)} (${hourAmountText(item, types)}) ${effect} heures ${ofName(ownerName)}. Le motif lui sera envoyé par e-mail et montré dans « Mes heures ».`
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
 * « La déclaration du 12 juin, 14:00–16:00 (2h, Associatives) sera retirée de vos heures. » ;
 * côté admin, « … des heures de Camille Martin. ». Sujet : la déclaration, au
 * singulier quelle que soit la durée. Type nommé seulement à partir de deux types.
 */
export function hourEntryRemovalText(
  item: { durationMinutes: number; hourTypeId: string; startTime: string; endTime: string },
  types: readonly HourType[],
  ownerName: string | null,
): string {
  const from = ownerName ? `des heures ${ofName(ownerName)}` : 'de vos heures'
  return `La déclaration du ${hourSpanText(item)} (${hourAmountText(item, types)}) sera retirée ${from}.`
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
