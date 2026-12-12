import { fr } from 'date-fns/locale'
import { HOUR_TYPE_COLORS, type HourTypeColor, type HourTypeColorKey } from '@timepick/shared'
import {
  addOrgDays,
  formatOrgDay,
  orgDaysBetween,
  orgInstantOf,
  orgToday,
  type OrgDay,
} from '@/lib/orgTime'

/** Racine des routes de la maquette. */
export const BASE = '/design-system/maquette-heures'

export const CURRENT_MEMBER_ID = 'm1'
export const ADMIN_NAME = 'Claire Admin'

/** Couleur d'un type : celle du contrat partagé (série ou `#rrggbb`). */
export type TypeColor = HourTypeColor

export interface HourType {
  id: string
  name: string
  /** Code court de la pastille : 1 ou 2 caractères, unique sans tenir compte de la casse. */
  code: string
  /** Clé de la série catégorielle (`HOUR_TYPE_COLORS`), ou couleur personnalisée `#rrggbb`. */
  color: TypeColor
  isDefault: boolean
}

/** Code unique par défaut : initiale, sinon une autre lettre du nom, sinon initiale + lettre. */
export function suggestTypeCode(
  name: string,
  types: HourType[],
  ignoreId: string | null,
): string {
  const taken = new Set(
    types
      .filter((t) => t.id !== ignoreId)
      .map((t) => t.code.toLowerCase()),
  )
  const letters = [...name.toUpperCase()].filter((c) => /\p{L}/u.test(c))
  const candidates = [
    ...letters,
    ...letters.slice(1).map((c) => letters[0] + c),
  ]
  return candidates.find((c) => !taken.has(c.toLowerCase())) ?? letters[0] ?? ''
}

/** Première couleur de la série non utilisée (sinon la première). */
export function nextFreeColor(types: HourType[]): HourTypeColorKey {
  const used = new Set<string>(types.map((t) => t.color))
  return HOUR_TYPE_COLORS.find((c) => !used.has(c)) ?? HOUR_TYPE_COLORS[0]
}

export interface ProtoMember {
  id: string
  firstName: string
  lastName: string
}

export interface ProtoEvent {
  id: string
  name: string
  startsOn: OrgDay
  endsOn: OrgDay
  typeId: string
  invitedIds: string[]
}

export interface ProtoSlot {
  id: string
  eventId: string
  day: OrgDay
  start: string
  end: string
  /** Exception de type sur le créneau ; `null` = comme l'événement. */
  typeId: string | null
  capacity: number
}

export interface ProtoBooking {
  id: string
  slotId: string
  memberId: string
  absent: boolean
}

export interface Exercise {
  id: string
  name: string
  startsOn: OrgDay
  endsOn: OrgDay
  isReference: boolean
}

export type Editor = { kind: 'member' } | { kind: 'admin'; name: string }

export interface Declaration {
  id: string
  memberId: string
  eventId: string | null
  typeId: string
  day: OrgDay
  start: string
  end: string
  comment: string
  createdBy: Editor
  createdOn: OrgDay
  /** `null` = jamais modifiée depuis sa création. */
  modifiedBy: Editor | null
  modifiedOn: OrgDay | null
  seq: number
}

export interface ProtoState {
  types: HourType[]
  members: ProtoMember[]
  events: ProtoEvent[]
  slots: ProtoSlot[]
  bookings: ProtoBooking[]
  declarations: Declaration[]
  exercises: Exercise[]
  nextSeq: number
}

/** Heure réalisée (créneau) ou déclarée, forme commune des surfaces. */
export interface HourEntry {
  kind: 'slot' | 'declaration'
  id: string
  memberId: string
  eventId: string | null
  typeId: string
  day: OrgDay
  start: string
  end: string
  absent: boolean
  comment: string
  declaration: Declaration | null
}

// --- Heures -----------------------------------------------------------------

function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

/** Durée d'une plage : fin ≤ début = lendemain, 24 h au plus. */
export function durationMinutes(start: string, end: string): number {
  const diff = toMinutes(end) - toMinutes(start)
  return diff > 0 ? diff : diff + 1440
}

export function endsNextDay(start: string, end: string): boolean {
  return toMinutes(end) <= toMinutes(start)
}

export function addMinutesToTime(time: string, minutes: number): string {
  const total = (((toMinutes(time) + minutes) % 1440) + 1440) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export function fmtDay(day: OrgDay, pattern: string): string {
  return formatOrgDay(day, pattern, { locale: fr })
}

/** Période d'un événement : « du 12 au 14 juin 2026 ». */
export function eventPeriod(
  event: Pick<ProtoEvent, 'startsOn' | 'endsOn'>,
): string {
  const { startsOn: a, endsOn: b } = event
  if (a === b) return `du ${fmtDay(a, 'd MMMM yyyy')}`
  if (a.slice(0, 7) === b.slice(0, 7))
    return `du ${fmtDay(a, 'd')} au ${fmtDay(b, 'd MMMM yyyy')}`
  if (a.slice(0, 4) === b.slice(0, 4))
    return `du ${fmtDay(a, 'd MMMM')} au ${fmtDay(b, 'd MMMM yyyy')}`
  return `du ${fmtDay(a, 'd MMMM yyyy')} au ${fmtDay(b, 'd MMMM yyyy')}`
}

/** Jour de fin d'une plage commençant le jour `day`. */
export function endDayOf(day: OrgDay, start: string, end: string): OrgDay {
  return endsNextDay(start, end) ? addOrgDays(day, 1) : day
}

/** Vrai si la fin de la plage est dans le futur (ou n'existe pas, changement d'heure). */
export function endsInFuture(day: OrgDay, start: string, end: string): boolean {
  const result = orgInstantOf(endDayOf(day, start, end), end)
  return !result.ok || new Date(result.instant).getTime() > Date.now()
}

// --- Sélecteurs -------------------------------------------------------------

export function slotTypeId(state: ProtoState, slot: ProtoSlot): string {
  return slot.typeId ?? state.events.find((e) => e.id === slot.eventId)!.typeId
}

export function isRealizedSlot(slot: ProtoSlot): boolean {
  return slot.day < orgToday()
}

export function entriesForMember(
  state: ProtoState,
  memberId: string,
): HourEntry[] {
  const slotEntries: HourEntry[] = state.bookings
    .filter((b) => b.memberId === memberId)
    .map((b) => {
      const slot = state.slots.find((s) => s.id === b.slotId)!
      return {
        kind: 'slot' as const,
        id: b.id,
        memberId,
        eventId: slot.eventId,
        typeId: slotTypeId(state, slot),
        day: slot.day,
        start: slot.start,
        end: slot.end,
        absent: b.absent,
        comment: '',
        declaration: null,
      }
    })
  const declEntries: HourEntry[] = state.declarations
    .filter((d) => d.memberId === memberId)
    .map((d) => ({
      kind: 'declaration' as const,
      id: d.id,
      memberId,
      eventId: d.eventId,
      typeId: d.typeId,
      day: d.day,
      start: d.start,
      end: d.end,
      absent: false,
      comment: d.comment,
      declaration: d,
    }))
  return [...slotEntries, ...declEntries]
}

/** Heures comptées d'un membre : créneaux terminés non absents + déclarations. */
export function isCounted(entry: HourEntry): boolean {
  if (entry.kind === 'declaration') return true
  return !entry.absent && entry.day < orgToday()
}

export function inExercise(day: OrgDay, exercise: Exercise | null): boolean {
  return (
    exercise === null || (day >= exercise.startsOn && day <= exercise.endsOn)
  )
}

export function totalsByType(
  entries: HourEntry[],
  exercise: Exercise | null,
): Map<string, number> {
  const totals = new Map<string, number>()
  for (const entry of entries) {
    if (!isCounted(entry) || !inExercise(entry.day, exercise)) continue
    totals.set(
      entry.typeId,
      (totals.get(entry.typeId) ?? 0) + durationMinutes(entry.start, entry.end),
    )
  }
  return totals
}

export function lastDeclaration(
  state: ProtoState,
  memberId: string,
): Declaration | null {
  const own = state.declarations.filter((d) => d.memberId === memberId)
  return own.length === 0 ? null : own.reduce((a, b) => (b.seq > a.seq ? b : a))
}

/** Événements auxquels le membre est invité, passés compris. */
export function invitedEvents(
  state: ProtoState,
  memberId: string | null,
): ProtoEvent[] {
  return memberId === null
    ? []
    : state.events.filter((e) => e.invitedIds.includes(memberId))
}

export function memberName(member: ProtoMember): string {
  return `${member.firstName} ${member.lastName}`
}

export function defaultType(state: ProtoState): HourType {
  return state.types.find((t) => t.isDefault) ?? state.types[0]
}

export function eventName(
  state: ProtoState,
  eventId: string | null,
): string | null {
  return eventId === null
    ? null
    : (state.events.find((e) => e.id === eventId)?.name ?? null)
}

export function typeName(state: ProtoState, typeId: string): string {
  return state.types.find((t) => t.id === typeId)?.name ?? ''
}

/** Phrase de trace d'une déclaration, pour le membre (sans nom) ou l'admin (avec auteur). */
export function traceText(
  declaration: Declaration,
  audience: 'member' | 'admin',
): string | null {
  const editor = declaration.modifiedBy ?? declaration.createdBy
  const verb = declaration.modifiedBy ? 'Modifiée' : 'Ajoutée'
  const on = fmtDay(
    declaration.modifiedOn ?? declaration.createdOn,
    'd MMMM yyyy',
  )
  if (audience === 'member') {
    return editor.kind === 'admin'
      ? `${verb} par un administrateur le ${on}`
      : null
  }
  const who = editor.kind === 'admin' ? editor.name : 'le membre'
  return `${verb} par ${who} le ${on}`
}

function absoluteStart(day: OrgDay, start: string): number {
  return orgDaysBetween('2000-01-01' as OrgDay, day) * 1440 + toMinutes(start)
}

/** Simule le refus 409 du serveur : première heure du membre qui chevauche la plage. */
export function findOverlap(
  entries: HourEntry[],
  day: OrgDay,
  start: string,
  end: string,
  ignoreId: string | null,
): HourEntry | null {
  const from = absoluteStart(day, start)
  const to = from + durationMinutes(start, end)
  return (
    entries.find((entry) => {
      if (entry.id === ignoreId || entry.absent) return false
      if (entry.kind === 'slot' && entry.day >= orgToday()) return false
      const a = absoluteStart(entry.day, entry.start)
      const b = a + durationMinutes(entry.start, entry.end)
      return from < b && a < to
    }) ?? null
  )
}
