/**
 * Noms ICU hérités → identifiant IANA actuel, pour les zones renommées par
 * l'IANA dont ICU (Node, Chrome) garde l'ancien nom comme identifiant canonique.
 *
 * Firefox et Safari rapportent le nom actuel (`Asia/Kolkata`), Chrome l'ancien
 * (`Asia/Calcutta`). Et un PostgreSQL compilé sur le tzdata système d'une
 * distribution récente (image Debian `postgres:16`) ne connaît plus que le nom
 * actuel. La liste admise porte donc le nom actuel ; ces paires servent à
 * reconnaître l'ancien nom (fuseau de l'appareil, valeur déjà enregistrée).
 * Chaque paire désigne la même zone : la remplacer ne change aucune heure.
 */
export const LEGACY_TIMEZONE_IDS: ReadonlyMap<string, string> = new Map([
  ['Africa/Asmera', 'Africa/Asmara'],
  ['America/Buenos_Aires', 'America/Argentina/Buenos_Aires'],
  ['America/Catamarca', 'America/Argentina/Catamarca'],
  ['America/Coral_Harbour', 'America/Atikokan'],
  ['America/Cordoba', 'America/Argentina/Cordoba'],
  ['America/Godthab', 'America/Nuuk'],
  ['America/Indianapolis', 'America/Indiana/Indianapolis'],
  ['America/Jujuy', 'America/Argentina/Jujuy'],
  ['America/Louisville', 'America/Kentucky/Louisville'],
  ['America/Mendoza', 'America/Argentina/Mendoza'],
  ['Asia/Calcutta', 'Asia/Kolkata'],
  ['Asia/Katmandu', 'Asia/Kathmandu'],
  ['Asia/Rangoon', 'Asia/Yangon'],
  ['Asia/Saigon', 'Asia/Ho_Chi_Minh'],
  ['Atlantic/Faeroe', 'Atlantic/Faroe'],
  ['Europe/Kiev', 'Europe/Kyiv'],
  ['Pacific/Enderbury', 'Pacific/Kanton'],
  ['Pacific/Ponape', 'Pacific/Pohnpei'],
  ['Pacific/Truk', 'Pacific/Chuuk'],
])

/** Identifiant IANA actuel d'un fuseau : l'ancien nom ICU remplacé, tout autre identifiant inchangé. */
export function currentTimezoneId(id: string): string {
  return LEGACY_TIMEZONE_IDS.get(id) ?? id
}
