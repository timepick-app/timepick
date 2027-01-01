import { formatOrgDate, formatOrgTime, isSameOrgDay, orgSlotLastInstant } from './orgTimezone'

/**
 * Pré-format SERVEUR des variables `slot_date` / `slot_time` des e-mails de
 * réservation et d'annulation (Story 1.5, créneaux multi-jours).
 *
 * Pourquoi un helper serveur dédié : `formatSlotRange` / `isMultiDaySlot`
 * vivent dans `client/src/lib/utils.ts` et sont inaccessibles côté serveur.
 * Le moteur d'interpolation `substituteVariables` ne supporte pas les blocs
 * conditionnels → c'est le caller qui pré-formate. On centralise ici la logique
 * partagée par les 3 callers (confirmation + annulation utilisateur, renvoi
 * d'annulation admin) pour éviter une triple copie inline.
 *
 * Décision D-1 (revue Story 1.4) : les e-mails affichent la PLAGE DE DATES
 * (« du … au … »), jamais un décompte « N jours ».
 *
 * Jours et heures sont ceux de l'organisation (`orgTimezone`), jamais ceux du
 * process : un conteneur en UTC affichait 08:00 pour un créneau de 10:00, et
 * pouvait classer « mono-jour » un créneau de 23:00 à 01:00. Mêmes formes que
 * `orgSlotEmailDateSql` / `orgSlotEmailTimeSql` (e-mails de présence).
 */

/**
 * Variable `slot_date` de l'e-mail. Le jour de fin est le dernier jour occupé
 * (`orgSlotLastInstant`, AD-7) : un créneau 20:00 → 00:00 reste d'un seul jour.
 * - Mono-jour : `dd/MM/yyyy` (FR12).
 * - Multi-jours : `du dd/MM/yyyy au dd/MM/yyyy` (plage complète — FR11).
 */
export function formatSlotEmailDate(start: Date, end: Date): string {
  const last = orgSlotLastInstant(start, end)
  if (!isSameOrgDay(start, last)) {
    return `du ${formatOrgDate(start)} au ${formatOrgDate(last)}`
  }
  return formatOrgDate(start)
}

/**
 * Variable `slot_time` de l'e-mail : `HH:mm → HH:mm`, identique en mono et en
 * multi-jours. La plage de dates portée par `slot_date` lève l'ambiguïté.
 * Notation des horaires et séparateur flèche des écrans (convention du design
 * system pour les plages horaires).
 */
export function formatSlotEmailTime(start: Date, end: Date): string {
  return `${formatOrgTime(start)} → ${formatOrgTime(end)}`
}

/** Variable `slot_duration` : « 3h », « 1h30 », arrondie à la minute comme les heures réalisées. */
export function formatSlotEmailDuration(start: Date, end: Date): string {
  const minutes = Math.round((end.getTime() - start.getTime()) / 60_000)
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)}h${rest === 0 ? '' : String(rest).padStart(2, '0')}`
}
