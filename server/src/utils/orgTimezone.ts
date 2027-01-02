/**
 * Fuseau de l'organisation : seul point du serveur qui le connaît.
 *
 * Tout ce qui confronte un instant (`timestamptz`, `Date`, `NOW()`) à un jour
 * civil ou à une heure affichée passe par ce module : bornes d'exercice
 * (heures & présences, AD-2), dates et heures des e-mails, exports CSV, noms de
 * fichiers. Le fuseau du process Node ou de la session PostgreSQL n'intervient
 * jamais — c'est ce qui garantit les mêmes jours et les mêmes heures sur toutes
 * les surfaces, quel que soit l'hébergement (un conteneur tourne en UTC).
 *
 * Le fuseau est réglable (clé `app_config.organization_timezone`, défaut
 * `Europe/Paris`) et gardé en mémoire ici : chargé avant `listen`, remplacé
 * par le service d'écriture après succès de l'écriture en base. Les helpers
 * restent synchrones et relisent ce cache à chaque appel ; une requête SQL qui
 * en dépend se construit donc à l'appel, jamais en constante de module. Valable
 * parce que le serveur est mono-process : plusieurs process garderaient chacun
 * leur copie.
 *
 * Deux familles : des expressions SQL (`…Sql`) quand le calcul vit dans une
 * requête, des fonctions sur `Date` quand le service formate en JavaScript.
 * Tout nouveau besoin de fuseau = un nouveau helper ici, jamais un nom de
 * fuseau, `date-fns format` ou `toLocale…` ailleurs côté serveur.
 */

/** Fuseau d'une instance qui n'en a jamais réglé. */
export const DEFAULT_ORG_TIMEZONE = 'Europe/Paris'

/**
 * Forme d'un identifiant de fuseau : le fuseau est injecté en littéral dans
 * `AT TIME ZONE`, ce garde-fou interdit quote, espace et point-virgule même si
 * un appelant oubliait de valider contre la liste admise.
 */
const TIMEZONE_ID_PATTERN = /^[A-Za-z0-9_+\-/]+$/

let currentTimezone = DEFAULT_ORG_TIMEZONE

/** Le fuseau courant de l'organisation (identifiant IANA). */
export function getOrgTimezone(): string {
  return currentTimezone
}

/**
 * Remplace le fuseau en mémoire. Seuls le chargement au démarrage, le service
 * d'écriture (après succès de l'écriture en base) et les tests l'appellent ;
 * l'appartenance à la liste admise est vérifiée par l'appelant. Lève sur un
 * identifiant de forme invalide ou inconnu d'`Intl`.
 */
export function setOrgTimezone(timezone: string): void {
  if (!TIMEZONE_ID_PATTERN.test(timezone)) {
    throw new Error(`Fuseau horaire invalide : ${JSON.stringify(timezone)}`)
  }
  formattersFor(timezone)
  currentTimezone = timezone
}

/** Composantes civiles d'un instant, en heure de l'organisation (chaînes complétées à 2 chiffres). */
interface OrgDateParts {
  year: string
  month: string
  day: string
  hour: string
  minute: string
}

interface ZoneFormatters {
  parts: Intl.DateTimeFormat
  longDate: Intl.DateTimeFormat
}

/**
 * Formateurs d'affichage par fuseau, construits au premier usage puis
 * réutilisés. Seuls les fuseaux réellement posés comme fuseau d'organisation y
 * entrent ; la liste admise n'utilise que `offsetFormatters` (mesuré : ces deux
 * formateurs pour ~420 fuseaux coûtent ~34 Mo de mémoire native).
 */
const formattersByZone = new Map<string, ZoneFormatters>()
const offsetFormatters = new Map<string, Intl.DateTimeFormat>()

function formattersFor(timeZone: string): ZoneFormatters {
  let formatters = formattersByZone.get(timeZone)
  if (!formatters) {
    formatters = {
      parts: new Intl.DateTimeFormat('fr-FR', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
      longDate: new Intl.DateTimeFormat('fr-FR', { timeZone, day: 'numeric', month: 'long', year: 'numeric' }),
    }
    formattersByZone.set(timeZone, formatters)
  }
  return formatters
}

function orgParts(date: Date): OrgDateParts {
  const parts: Record<string, string> = {}
  for (const { type, value } of formattersFor(currentTimezone).parts.formatToParts(date)) parts[type] = value
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute }
}

/**
 * Décalage UTC de `timeZone` à l'instant `at`, `±HH:MM` (`+00:00` pour UTC).
 * Sert à présenter la liste des fuseaux admis, pas à convertir un instant.
 */
export function utcOffsetOf(timeZone: string, at: Date = new Date()): string {
  let formatter = offsetFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    offsetFormatters.set(timeZone, formatter)
  }
  const name = formatter.formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
  // `longOffset` rend `GMT+05:30`, `GMT-03:00`, ou `GMT` seul pour un décalage nul.
  return name === 'GMT' ? '+00:00' : name.slice(3)
}

/** `JJ/MM/AAAA` en heure de l'organisation. */
export function formatOrgDate(date: Date): string {
  const p = orgParts(date)
  return `${p.day}/${p.month}/${p.year}`
}

/**
 * `HH:MM` en heure de l'organisation : seule notation des horaires (exports
 * CSV, e-mails), celle des écrans. Une durée s'écrit « 4h30 », jamais un horaire.
 */
export function formatOrgTime(date: Date): string {
  const p = orgParts(date)
  return `${p.hour}:${p.minute}`
}

/** `JJ/MM/AAAA HH:MM` en heure de l'organisation — même forme que `orgDateTimeTextSql`. */
export function formatOrgDateTime(date: Date): string {
  return `${formatOrgDate(date)} ${formatOrgTime(date)}`
}

/** `1er décembre 2026 à 10:05` en heure de l'organisation (expiration des liens dans les e-mails). */
export function formatOrgLongDateTime(date: Date): string {
  // `Intl` écrit « 1 décembre » : le premier du mois se corrige ici.
  const day = formattersFor(currentTimezone).longDate.format(date).replace(/^1 /, '1er ')
  return `${day} à ${formatOrgTime(date)}`
}

/** Le jour courant de l'organisation, `AAAA-MM-JJ` (date d'extraction dans un nom de fichier). */
export function orgTodayIso(now: Date = new Date()): string {
  const p = orgParts(now)
  return `${p.year}-${p.month}-${p.day}`
}

/** Les deux instants tombent le même jour civil de l'organisation. */
export function isSameOrgDay(a: Date, b: Date): boolean {
  return formatOrgDate(a) === formatOrgDate(b)
}

/**
 * Dernier instant occupé par un créneau (AD-7), seule source de la règle côté
 * serveur : `max(start, end − 1 ms)`. Son jour civil est le jour de fin : un
 * créneau 20h → 00h reste sur son jour, 00h → 00h le lendemain occupe un jour.
 * Pendant SQL : `orgSlotLastInstantSql`.
 */
export function orgSlotLastInstant(start: Date, end: Date): Date {
  return new Date(Math.max(start.getTime(), end.getTime() - 1))
}

/**
 * Expression SQL `timestamptz` : même règle qu'`orgSlotLastInstant`, à la
 * résolution de PostgreSQL (`end − 1 µs`).
 */
export function orgSlotLastInstantSql(startExpr: string, endExpr: string): string {
  return `GREATEST((${startExpr}), (${endExpr}) - interval '1 microsecond')`
}

/**
 * Expression SQL `timestamptz` : l'instant où commence le jour civil
 * `dateExpr` (minuit, heure de l'organisation).
 */
function dayStartSql(dateExpr: string): string {
  return `((${dateExpr})::timestamp AT TIME ZONE '${currentTimezone}')`
}

/**
 * Expression SQL booléenne : l'exercice est terminé, c'est-à-dire que son
 * dernier jour est entièrement écoulé en heure de l'organisation — l'instant
 * courant a atteint minuit, heure de l'organisation, du lendemain de `ends_on`.
 *
 * @param endsOnExpr expression SQL de type `DATE` (colonne ou paramètre casté).
 * @param nowExpr expression SQL `timestamptz` de l'instant courant ; `NOW()` en
 *   production, un instant fixe en test pour épingler la frontière de minuit.
 */
export function exerciseEndedSql(endsOnExpr: string, nowExpr = 'NOW()'): string {
  return `(${nowExpr} >= ${dayStartSql(`(${endsOnExpr}) + 1`)})`
}

/**
 * Expression SQL booléenne : l'instant `startTimeExpr` tombe dans l'exercice
 * `[startsOnExpr, endsOnExpr]`, jours civils inclus, en heure de l'organisation.
 * Un créneau appartient à l'exercice où il COMMENCE : celui qui déborde minuit
 * du dernier jour reste rangé dans l'exercice de son début, et dans lui seul.
 *
 * Sargable : `startTimeExpr` est comparé tel quel à deux bornes calculées
 * depuis l'exercice seul, ce qui laisse l'index sur `slots.start_time`
 * utilisable. Ne jamais réécrire en `(start_time AT TIME ZONE …)::date BETWEEN …` :
 * convertir chaque ligne interdit l'index.
 *
 * @param startTimeExpr expression SQL `timestamptz` (typiquement `start_time`
 *   de `accountable_bookings`).
 * @param startsOnExpr expression SQL `DATE` du premier jour inclus.
 * @param endsOnExpr expression SQL `DATE` du dernier jour inclus.
 */
export function startsInExerciseSql(startTimeExpr: string, startsOnExpr: string, endsOnExpr: string): string {
  return `(${startTimeExpr} >= ${dayStartSql(startsOnExpr)} AND ${startTimeExpr} < ${dayStartSql(`(${endsOnExpr}) + 1`)})`
}

/**
 * Expression SQL `text` : l'instant `timestampExpr` en date et heure locales de
 * l'organisation, `JJ/MM/AAAA HH:MM` (exports CSV, e-mails). Le formatage reste
 * en SQL : ni le fuseau du process Node ni celui de la session n'interviennent.
 *
 * @param timestampExpr expression SQL `timestamptz`.
 */
export function orgDateTimeTextSql(timestampExpr: string): string {
  return `to_char((${timestampExpr}) AT TIME ZONE '${currentTimezone}', 'DD/MM/YYYY HH24:MI')`
}

/** Expression SQL `timestamp` : l'instant `timestampExpr` en heure locale de l'organisation. */
function orgLocalSql(timestampExpr: string): string {
  return `((${timestampExpr}) AT TIME ZONE '${currentTimezone}')`
}

/**
 * Expression SQL `text` : variable `slot_date` d'un e-mail, en heure de
 * l'organisation. `JJ/MM/AAAA` quand le créneau occupe un seul jour civil
 * (AD-7 : 20h → 00h compte pour un jour), `du JJ/MM/AAAA au JJ/MM/AAAA` sinon,
 * le « au » étant le dernier jour occupé — même forme que `formatSlotEmailDate`.
 *
 * @param startExpr expression SQL `timestamptz` du début du créneau.
 * @param endExpr expression SQL `timestamptz` de sa fin.
 */
export function orgSlotEmailDateSql(startExpr: string, endExpr: string): string {
  const start = orgLocalSql(startExpr)
  const last = orgLocalSql(orgSlotLastInstantSql(startExpr, endExpr))
  return `(CASE WHEN ${start}::date = ${last}::date
    THEN to_char(${start}, 'DD/MM/YYYY')
    ELSE 'du ' || to_char(${start}, 'DD/MM/YYYY') || ' au ' || to_char(${last}, 'DD/MM/YYYY') END)`
}

/**
 * Expression SQL `text` : variable `slot_time` d'un e-mail, `HH:MM → HH:MM` en
 * heure de l'organisation — même forme que `formatSlotEmailTime`.
 */
export function orgSlotEmailTimeSql(startExpr: string, endExpr: string): string {
  return `(to_char(${orgLocalSql(startExpr)}, 'HH24:MI') || ' → ' || to_char(${orgLocalSql(endExpr)}, 'HH24:MI'))`
}
