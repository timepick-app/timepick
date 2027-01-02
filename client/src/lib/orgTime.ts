import { format, type FormatOptions } from 'date-fns'
import { TZDate, tz, tzOffset } from '@date-fns/tz'
import { currentTimezoneId } from '@timepick/shared'

/**
 * Seul détenteur du fuseau de l'organisation côté client.
 *
 * Le fournisseur racine (`OrgTimezoneProvider`) pose le fuseau reçu de
 * `GET /api/public/organization` avant de rendre la moindre route ; tout
 * formatage d'un instant ou rattachement à un jour civil passe ensuite par ce
 * module, jamais par le fuseau du navigateur. Le singleton n'est pas réactif :
 * un changement de fuseau recharge la page.
 */

declare const orgDayBrand: unique symbol
declare const orgWallBrand: unique symbol

/** Jour civil dans le fuseau de l'organisation, `YYYY-MM-DD`. */
export type OrgDay = string & { readonly [orgDayBrand]: true }

/**
 * Heure murale dans le fuseau de l'organisation, `YYYY-MM-DDTHH:mm:ss`, sans
 * décalage : jamais un instant, seule forme passée à FullCalendar.
 */
export type OrgWall = string & { readonly [orgWallBrand]: true }

/**
 * Chaîne d'instant : toute `string` sauf un `OrgDay` ou un `OrgWall`, refusés
 * à la compilation (un jour civil ou une heure murale n'est pas un instant).
 */
type InstantString = string & {
  readonly [orgDayBrand]?: never
  readonly [orgWallBrand]?: never
}

/** Instant : `Date`, horodatage en millisecondes ou chaîne ISO à décalage. */
type Instant = Date | number | InstantString

/** Heure suivie d'un décalage explicite (`Z` ou `±hh:mm`, seules formes de la norme ECMAScript). */
const ISO_WITH_OFFSET = /T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i

const DAY_MS = 86_400_000
const MINUTE_MS = 60_000

/** Heure murale saisie dans un formulaire : `HH:mm`, de `00:00` à `23:59`. */
const TIME_OF_DAY = /^([01]\d|2[0-3]):([0-5]\d)$/

/** Forme d'un `OrgDay`. */
const DAY_STRING = /^\d{4}-\d{2}-\d{2}$/

/**
 * Forme texte d'un marqueur FullCalendar : `YYYY-MM-DD` ou
 * `YYYY-MM-DDTHH:mm[:ss]`, sans décalage.
 */
const MARKER_STRING = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}(?::\d{2})?)?$/

/**
 * Refuse à l'exécution une chaîne sans décalage (`2026-06-11`,
 * `2026-06-11T20:00`) : `Date` la lirait dans le fuseau du navigateur, en
 * silence, et l'heure affichée serait fausse dès qu'il diffère de celui de
 * l'organisation.
 */
function checkedInstant(instant: Instant): Date | number | string {
  if (typeof instant === 'string' && !ISO_WITH_OFFSET.test(instant)) {
    throw new Error(`[OrgTime] instant sans décalage refusé : « ${instant} »`)
  }
  return instant
}

/** Minuit UTC du jour civil : ancre neutre pour l'arithmétique et le formatage d'un `OrgDay`. */
function dayAnchor(day: OrgDay): number {
  const [year, month, date] = day.split('-').map(Number)
  return Date.UTC(year, month - 1, date)
}

function dayFromAnchor(anchor: number): OrgDay {
  return new Date(anchor).toISOString().slice(0, 10) as OrgDay
}

let orgTimezone: string | null = null

/**
 * Pose le fuseau de l'organisation. Lève une `RangeError` si l'identifiant
 * n'est pas un fuseau connu du navigateur : formater ensuite donnerait des
 * dates invalides sur tous les écrans.
 */
export function setOrgTimezone(zone: string): void {
  new Intl.DateTimeFormat('fr-FR', { timeZone: zone })
  orgTimezone = zone
}

/**
 * Fuseau de l'organisation. Lève une erreur s'il n'a pas encore été posé :
 * aucun repli silencieux sur `Europe/Paris` ni sur le fuseau du navigateur.
 */
export function getOrgTimezone(): string {
  if (orgTimezone === null) {
    throw new Error("[OrgTime] fuseau de l'organisation lu avant d'avoir été chargé")
  }
  return orgTimezone
}

/**
 * Fuseau du navigateur. Deux usages seulement, jamais un affichage d'heure :
 * pré-remplir le choix du fuseau de l'organisation dans l'assistant
 * d'installation (FR80) et décider de la mention « heures de … » (FR86).
 */
export function browserTimezone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone
}

/** Fuseau présélectionné par l'assistant quand celui de l'appareil n'est pas proposé (AD-2). */
export const PREFILL_FALLBACK_TIMEZONE = 'Europe/Paris'

/**
 * Fuseau de l'appareil tel qu'il figure dans la liste admise du serveur, sinon
 * `null`. La liste porte les noms IANA actuels : Chrome rapporte encore
 * certains anciens noms ICU (`Asia/Calcutta`), Firefox et Safari le nom actuel
 * (`Asia/Kolkata`), d'où la comparaison par `currentTimezoneId`.
 */
export function deviceTimezoneInList(allowed: readonly { id: string }[], browser: string = browserTimezone()): string | null {
  const device = currentTimezoneId(browser)
  return allowed.some((entry) => entry.id === device) ? device : null
}

/**
 * Pré-remplissage du fuseau dans l'assistant d'installation (FR80, AD-2) :
 * celui de l'appareil s'il figure dans la liste admise du serveur, sinon
 * `Europe/Paris`. Jamais un repli d'affichage : `getOrgTimezone` n'en a aucun.
 */
export function prefillOrgTimezone(allowed: readonly { id: string }[], browser: string = browserTimezone()): string {
  return deviceTimezoneInList(allowed, browser) ?? PREFILL_FALLBACK_TIMEZONE
}

/** Décalage `±HH:MM` (liste admise du serveur) en minutes. */
export function utcOffsetMinutes(utcOffset: string): number {
  const match = /^([+-])(\d{2}):(\d{2})$/.exec(utcOffset)
  if (!match) throw new Error(`[OrgTime] décalage UTC illisible : « ${utcOffset} »`)
  const minutes = Number(match[2]) * 60 + Number(match[3])
  return match[1] === '-' ? -minutes : minutes
}

/**
 * Durée signée en heures, format court : `+1`, `−6`, `+5:30`, `0`. Signe moins
 * typographique (U+2212).
 */
function formatSignedHours(minutes: number): string {
  if (minutes === 0) return '0'
  const abs = Math.abs(minutes)
  const hours = Math.floor(abs / 60)
  const rest = abs % 60
  return `${minutes < 0 ? '\u2212' : '+'}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`
}

/** Libellé d'une entrée de la liste admise : « Europe/Paris — UTC+1 » (FR79). */
export function timezoneLabel(entry: { id: string; utcOffset: string }): string {
  const minutes = utcOffsetMinutes(entry.utcOffset)
  return `${entry.id} — UTC${minutes === 0 ? '+0' : formatSignedHours(minutes)}`
}

/** Seconde date comparée par la mention « heures de … » (AD-9) : six mois plus tard. */
const SIX_MONTHS_MS = 183 * DAY_MS

/**
 * Libellé de fuseau (FR86, AD-9) : dernier segment de l'identifiant, `_` →
 * espace (`America/Argentina/Buenos_Aires` → « Buenos Aires »). `UTC` et
 * `Etc/*` n'ont pas de ville : leur décalage à l'instant `at` (« UTC »,
 * « UTC−5 » pour `Etc/GMT+5`). La liste admise porte les noms IANA actuels
 * (`Asia/Kolkata` → « Kolkata »), comme le sélecteur.
 */
function orgTimezoneLabel(zone: string, at: number): string {
  if (zone === 'UTC' || zone.startsWith('Etc/')) {
    const minutes = tzOffset(zone, new Date(at))
    return minutes === 0 ? 'UTC' : `UTC${formatSignedHours(minutes)}`
  }
  return zone.slice(zone.lastIndexOf('/') + 1).replaceAll('_', ' ')
}

/**
 * Mention « heures de … » (FR86, AD-9), seule décision de son affichage :
 * le libellé du fuseau de l'organisation si son décalage UTC diffère de celui
 * du navigateur maintenant ou dans six mois, sinon `null`. La comparaison
 * porte sur les décalages, pas sur les noms : deux alias d'une même zone
 * (`Asia/Calcutta`, `Asia/Kolkata`) n'affichent rien.
 */
export function orgHoursMention(now: number = Date.now(), browser: string = browserTimezone()): string | null {
  const zone = getOrgTimezone()
  const differs = [now, now + SIX_MONTHS_MS].some((at) => {
    const browserOffset = tzOffset(browser, new Date(at))
    // Fuseau du navigateur illisible : rien ne prouve qu'il coïncide, la mention s'affiche.
    if (Number.isNaN(browserOffset)) return true
    return tzOffset(zone, new Date(at)) !== browserOffset
  })
  return differs ? orgTimezoneLabel(zone, now) : null
}

/**
 * « 1er janvier », mais « 2 janvier » : un `d` suivi du mois en lettres devient
 * `do`, que la locale française n'applique qu'au premier du mois. Écrire « d MMMM ».
 */
const withFrenchFirst = (pattern: string): string => pattern.replace(/\bd(?= MMM)/, 'do')

/** Formate un instant dans le fuseau de l'organisation (motif date-fns). */
export function formatOrgInstant(
  instant: Instant,
  pattern: string,
  options?: Omit<FormatOptions, 'in'>,
): string {
  return format(checkedInstant(instant), withFrenchFirst(pattern), { ...options, in: tz(getOrgTimezone()) })
}

/**
 * Horaire affiché « 09:00 » en heure de l'organisation : seul format d'horaire
 * des écrans (une durée s'écrit « 4h30 », voir `formatMinutes`). Les motifs
 * composés (« d MMM HH:mm ») suivent la même notation.
 */
export function formatOrgTime(instant: Instant): string {
  return formatOrgInstant(instant, 'HH:mm')
}

/**
 * Formate un jour civil de l'organisation. Le motif ne doit contenir que des
 * jetons de date : un jour n'a pas d'heure.
 */
export function formatOrgDay(
  day: OrgDay,
  pattern: string,
  options?: Omit<FormatOptions, 'in'>,
): string {
  return format(dayAnchor(day), withFrenchFirst(pattern), { ...options, in: tz('UTC') })
}

/** Numéro du jour écrit sans son mois dans une période : « 1er » (au 5 juin), « 12 ». */
export function orgDayNumber(day: OrgDay): string {
  return day.endsWith('-01') ? '1er' : formatOrgDay(day, 'd')
}

/** Jour civil décalé de `days` jours (négatif : en arrière). */
export function addOrgDays(day: OrgDay, days: number): OrgDay {
  return dayFromAnchor(dayAnchor(day) + days * DAY_MS)
}

/** Nombre de jours civils de `from` à `to` (négatif si `to` précède `from`). */
export function orgDaysBetween(from: OrgDay, to: OrgDay): number {
  return Math.round((dayAnchor(to) - dayAnchor(from)) / DAY_MS)
}

/** Jour civil de l'organisation auquel appartient un instant. */
export function orgDayOf(instant: Instant): OrgDay {
  return formatOrgInstant(instant, 'yyyy-MM-dd') as OrgDay
}

/**
 * Jours civils occupés par un créneau (AD-7), seule source de la règle côté
 * client : premier = jour de `start` ; dernier = jour de `end − 1 ms`, jamais
 * avant le premier (durée nulle). Un créneau 20h → 00h reste sur son jour ;
 * 00h → 00h le lendemain occupe un seul jour.
 */
export function orgSlotDays(start: Instant, end: Instant): { first: OrgDay; last: OrgDay } {
  const first = orgDayOf(start)
  const lastOccupied = orgDayOf(new Date(checkedInstant(end)).getTime() - 1)
  return { first, last: lastOccupied < first ? first : lastOccupied }
}

/** Heure murale de l'organisation à un instant donné. */
export function orgWallOf(instant: Instant): OrgWall {
  return formatOrgInstant(instant, "yyyy-MM-dd'T'HH:mm:ss") as OrgWall
}

/** Heure murale de l'organisation maintenant. */
export function orgWallNow(): OrgWall {
  return orgWallOf(Date.now())
}

/**
 * Jour de l'organisation d'un marqueur FullCalendar (AD-5, fuseau nommé sans
 * plugin) : `Date` remise par un callback (`arg.date`), dont les composantes
 * UTC sont l'heure murale de l'organisation, ou sa forme texte (`dateStr`,
 * attribut `data-date` : `YYYY-MM-DD` ou `YYYY-MM-DDTHH:mm:ss`, sans décalage).
 * Lève sur toute autre chaîne (instant à décalage compris).
 */
export function orgDayOfMarker(marker: Date | string): OrgDay {
  if (typeof marker !== 'string') return dayFromAnchor(marker.getTime())
  const match = MARKER_STRING.exec(marker)
  if (!match) {
    throw new Error(`[OrgTime] marqueur FullCalendar invalide : « ${marker} »`)
  }
  return match[1] as OrgDay
}

/**
 * Jour et heure murale (`HH:mm`) d'un marqueur FullCalendar (AD-5) : bornes
 * d'une sélection de plage, à convertir ensuite par `orgInstantOf`. Même
 * lecture que `orgDayOfMarker` : composantes UTC d'un `Date`, ou forme texte
 * sans décalage (`HH:mm` = minuit pour un jour seul).
 */
export function orgDayTimeOfMarker(marker: Date | string): OrgDayTime {
  const day = orgDayOfMarker(marker)
  if (typeof marker !== 'string') return { day, time: marker.toISOString().slice(11, 16) }
  return { day, time: marker.length > 10 ? marker.slice(11, 16) : '00:00' }
}

/**
 * Même jour civil `years` années plus tard (négatif : plus tôt) ; un 29 février
 * devient le 28 d'une année non bissextile.
 */
export function addOrgYears(day: OrgDay, years: number): OrgDay {
  const [year, month, date] = day.split('-').map(Number)
  const lastOfMonth = new Date(Date.UTC(year + years, month, 0)).getUTCDate()
  return dayFromAnchor(Date.UTC(year + years, month - 1, Math.min(date, lastOfMonth)))
}

/** Jour civil de l'organisation aujourd'hui. */
export function orgToday(): OrgDay {
  return orgDayOf(Date.now())
}

/**
 * Saisie de formulaire (AD-6) : jour civil + heure murale `HH:mm` de
 * l'organisation. Forme d'état des formulaires et valeur de `DateTimePicker`,
 * jamais un `Date` du navigateur.
 */
export interface OrgDayTime {
  day: OrgDay
  time: string
}

/** Jour et heure murale (`HH:mm`) de l'organisation d'un instant : valeur initiale d'un formulaire. */
export function orgDayTimeOf(instant: Instant): OrgDayTime {
  return { day: orgDayOf(instant), time: formatOrgInstant(instant, 'HH:mm') }
}

/**
 * Résultat de `orgInstantOf` : l'instant ISO (`…Z`) à envoyer, ou le message
 * d'erreur de formulaire d'une heure qui n'existe pas ce jour-là.
 */
export type OrgInstantResult =
  | { ok: true; instant: string }
  | { ok: false; reason: 'nonexistent'; message: string }

/**
 * Seule conversion client d'une saisie (jour + heure murale de l'organisation)
 * en instant (AD-6).
 *
 * Chaque décalage UTC que prend le fuseau dans les 24 h autour de l'heure
 * saisie donne un instant candidat, retenu seulement si l'aller-retour
 * restitue l'heure saisie :
 * - aucun candidat : l'heure n'existe pas ce jour-là (passage à l'heure
 *   d'été) ; rien n'est deviné, le formulaire affiche le message ;
 * - deux candidats : l'heure existe deux fois (retour à l'heure d'hiver) ;
 *   l'instant le plus tôt est retenu explicitement. `TZDate` ne s'en charge
 *   pas : son choix dépend du fuseau du process (essai du 2026-11-25).
 *
 * Lève une `RangeError` sur un jour ou une heure mal formés : c'est une faute
 * de programmation, pas une saisie.
 */
export function orgInstantOf(day: OrgDay, time: string): OrgInstantResult {
  const timeMatch = TIME_OF_DAY.exec(time)
  if (!DAY_STRING.test(day) || dayFromAnchor(dayAnchor(day)) !== day || !timeMatch) {
    throw new RangeError(`[OrgTime] saisie invalide : « ${day} » « ${time} »`)
  }
  const zone = getOrgTimezone()
  const wallMs = dayAnchor(day) + (Number(timeMatch[1]) * 60 + Number(timeMatch[2])) * MINUTE_MS
  const offsets = new Set(
    [wallMs - DAY_MS, wallMs, wallMs + DAY_MS].map((ms) => tzOffset(zone, new Date(ms))),
  )
  const wall = `${day}T${time}:00`
  const candidates = [...offsets]
    .map((offset) => wallMs - offset * MINUTE_MS)
    .filter((ms) => orgWallOf(ms) === wall)
  if (candidates.length === 0) {
    return {
      ok: false,
      reason: 'nonexistent',
      message: `${time} n'existe pas le ${formatOrgDay(day, 'dd/MM/yyyy')} (changement d'heure)`,
    }
  }
  return { ok: true, instant: new Date(Math.min(...candidates)).toISOString() }
}

/**
 * Midi d'un jour civil de l'organisation, pour désigner ce jour à `DayPicker`
 * (`timeZone` de l'organisation) : `selected`, mois affiché, bornes. Midi
 * existe tous les jours, contrairement à minuit dans certains fuseaux.
 */
export function orgDayPickerDate(day: OrgDay): Date {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(new TZDate(year, month - 1, date, 12, 0, getOrgTimezone()).getTime())
}
