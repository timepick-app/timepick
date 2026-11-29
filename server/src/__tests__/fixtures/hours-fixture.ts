import { query } from '../../db'

/**
 * Jeu de test partagé « Heures & présences » : vue `accountable_bookings`,
 * tableau des heures, exports, Mon agenda. Une seule source pour que tous les
 * totaux d'une surface à l'autre se comparent sur les mêmes données.
 *
 * Toutes les dates comptables sont ABSOLUES, dans le passé réel, écrites en
 * UTC : `NOW()` ne se gèle pas (en test il vaut l'heure de début de la
 * transaction). Seuls les créneaux `ongoing` et `upcoming` sont relatifs à
 * `NOW()` — précisément ceux qui ne doivent PAS compter.
 *
 * Heure de Paris : UTC+2 en été (du dernier dimanche de mars au dernier
 * dimanche d'octobre), UTC+1 sinon.
 *
 * Insère tout par `query()` : appeler `seedHoursFixture()` APRÈS
 * `startTestTransaction()`, le rollback de fin de test efface le jeu. Les
 * exercices existants sont supprimés (dans la transaction) pour que les totaux
 * par exercice ne dépendent que de ce jeu.
 */

export type FixtureUser = 'alice' | 'bruno' | 'chloe' | 'denis'
export type FixtureExercise = 'y2425' | 'y2526' | 't1' | 'y2627'
export type FixtureSlot =
  | 'straddle'
  | 'autumn'
  | 'absence'
  | 'cancelled'
  | 'draft'
  | 'multiDay'
  | 'evening'
  | 'lastDay2330'
  | 'firstDayNext'
  | 'ongoing'
  | 'upcoming'

interface ExerciseSpec {
  name: string
  startsOn: string
  endsOn: string
  isReference: boolean
}

/**
 * Exercices du jeu. `y2526` est la référence ; `t1` chevauche `y2526` ;
 * `y2627` commence le lendemain du dernier jour de `y2526`. Aucun test ne
 * dépend de l'état « terminé » d'un exercice, qui change avec la date réelle.
 */
const EXERCISES: Record<FixtureExercise, ExerciseSpec> = {
  y2425: { name: '2024-2025', startsOn: '2024-09-01', endsOn: '2025-08-31', isReference: false },
  y2526: { name: '2025-2026', startsOn: '2025-09-01', endsOn: '2026-08-31', isReference: true },
  t1: { name: 'T1 2025-2026', startsOn: '2025-09-01', endsOn: '2025-12-31', isReference: false },
  y2627: { name: '2026-2027', startsOn: '2026-09-01', endsOn: '2027-08-31', isReference: false },
}

interface SlotSpec {
  event: 'published' | 'draft'
  /** Expression SQL `timestamptz`. */
  start: string
  end: string
  cancelledAt?: string
}

/**
 * Créneaux du jeu, avec leur raison d'être. Durées en minutes entre parenthèses.
 */
const SLOTS: Record<FixtureSlot, SlotSpec> = {
  // 31/08/2025 22:00 → 01/09/2025 03:00 Paris (300) : à cheval sur y2425 et
  // y2526, rangé dans y2425 seul (l'exercice où il commence).
  straddle: { event: 'published', start: `'2025-08-31T20:00:00Z'`, end: `'2025-09-01T01:00:00Z'` },
  // 04/10/2025 10:00 → 12:30 Paris (150) : dans y2526 ET t1 (exercices chevauchants).
  autumn: { event: 'published', start: `'2025-10-04T08:00:00Z'`, end: `'2025-10-04T10:30:00Z'` },
  // 10/01/2026 10:00 → 13:30 Paris (210) : alice et chloe y sont marquées absentes.
  absence: { event: 'published', start: `'2026-01-10T09:00:00Z'`, end: `'2026-01-10T12:30:00Z'` },
  // Passé mais annulé : jamais comptable.
  cancelled: {
    event: 'published',
    start: `'2026-02-07T09:00:00Z'`,
    end: `'2026-02-07T11:00:00Z'`,
    cancelledAt: `'2026-02-01T10:00:00Z'`,
  },
  // Passé mais événement non publié : jamais comptable.
  draft: { event: 'draft', start: `'2026-02-14T09:00:00Z'`, end: `'2026-02-14T11:00:00Z'` },
  // 14/03/2026 08:00 → 15/03/2026 18:00 Paris (2040) : multi-jours.
  multiDay: { event: 'published', start: `'2026-03-14T07:00:00Z'`, end: `'2026-03-15T17:00:00Z'` },
  // 20/05/2026 18:00 → 19:40 Paris (100) : 100 min ne tombent pas sur un
  // dixième d'heure — rend observable la règle d'arrondi des totaux.
  evening: { event: 'published', start: `'2026-05-20T16:00:00Z'`, end: `'2026-05-20T17:40:00Z'` },
  // 31/08/2026 23:30 → 01/09/2026 00:30 Paris (60) : dernier jour de y2526,
  // passe minuit — reste dans y2526.
  lastDay2330: { event: 'published', start: `'2026-08-31T21:30:00Z'`, end: `'2026-08-31T22:30:00Z'` },
  // 01/09/2026 00:30 → 02:30 Paris (120) : premier jour de y2627, hors y2526.
  firstDayNext: { event: 'published', start: `'2026-08-31T22:30:00Z'`, end: `'2026-09-01T00:30:00Z'` },
  // En cours : commencé, pas terminé — non comptable, désinscription encore possible.
  ongoing: { event: 'published', start: `NOW() - INTERVAL '1 hour'`, end: `NOW() + INTERVAL '1 hour'` },
  // À venir : non comptable.
  upcoming: { event: 'published', start: `NOW() + INTERVAL '7 days'`, end: `NOW() + INTERVAL '7 days 2 hours'` },
}

/** Réservations par membre. `bruno` est administrateur et inscrit : il compte aussi. */
const BOOKINGS: Record<FixtureUser, FixtureSlot[]> = {
  alice: [
    'straddle',
    'autumn',
    'absence',
    'cancelled',
    'draft',
    'multiDay',
    'lastDay2330',
    'firstDayNext',
    'ongoing',
    'upcoming',
  ],
  bruno: ['autumn', 'multiDay', 'evening'],
  // N'a qu'une absence : présente dans les tableaux, à 0 h.
  chloe: ['absence'],
  // Aucune réservation comptable : absente des tableaux.
  denis: ['upcoming'],
}

/** Absences, toutes marquées par `bruno` le 11/01/2026. */
const ABSENCES: Array<[FixtureUser, FixtureSlot]> = [
  ['alice', 'absence'],
  ['chloe', 'absence'],
]
export const ABSENCES_MARKED_AT = '2026-01-11T08:00:00.000Z'

export interface MemberHoursExpectation {
  /** Réservations comptables non absentes. */
  realizedSlots: number
  /** Somme de leurs `duration_minutes`. */
  minutes: number
  /** Réservations comptables marquées absentes. */
  absences: number
}

/**
 * Totaux attendus par exercice. Un membre absent d'un exercice n'y a aucune
 * réservation comptable (absences comprises).
 */
export const EXPECTED_BY_EXERCISE: Record<FixtureExercise, Partial<Record<FixtureUser, MemberHoursExpectation>>> = {
  y2425: { alice: { realizedSlots: 1, minutes: 300, absences: 0 } },
  y2526: {
    alice: { realizedSlots: 3, minutes: 150 + 2040 + 60, absences: 1 },
    bruno: { realizedSlots: 3, minutes: 150 + 2040 + 100, absences: 0 },
    chloe: { realizedSlots: 0, minutes: 0, absences: 1 },
  },
  t1: {
    alice: { realizedSlots: 1, minutes: 150, absences: 0 },
    bruno: { realizedSlots: 1, minutes: 150, absences: 0 },
  },
  y2627: { alice: { realizedSlots: 1, minutes: 120, absences: 0 } },
}

/** Minutes réalisées depuis le début, tous exercices confondus (Mon agenda sans référence). */
export const EXPECTED_ALL_TIME_MINUTES: Record<FixtureUser, number> = {
  alice: 300 + 150 + 2040 + 60 + 120,
  bruno: 150 + 2040 + 100,
  chloe: 0,
  denis: 0,
}

/** Réservations comptables attendues dans la vue, absences comprises. */
export const EXPECTED_ACCOUNTABLE: Array<[FixtureUser, FixtureSlot]> = [
  ['alice', 'straddle'],
  ['alice', 'autumn'],
  ['alice', 'absence'],
  ['alice', 'multiDay'],
  ['alice', 'lastDay2330'],
  ['alice', 'firstDayNext'],
  ['bruno', 'autumn'],
  ['bruno', 'multiDay'],
  ['bruno', 'evening'],
  ['chloe', 'absence'],
]

export interface HoursFixture {
  users: Record<FixtureUser, string>
  exercises: Record<FixtureExercise, string>
  events: { published: string; draft: string }
  slots: Record<FixtureSlot, string>
  /** Identifiant de la réservation de `user` sur `slot` ; lève si elle n'existe pas. */
  bookingId(user: FixtureUser, slot: FixtureSlot): string
}

async function insertId(sql: string, params: unknown[] = []): Promise<string> {
  const result = await query<{ id: string }>(sql, params)
  return result.rows[0].id
}

export async function seedHoursFixture(): Promise<HoursFixture> {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

  const users = {} as Record<FixtureUser, string>
  for (const user of Object.keys(BOOKINGS) as FixtureUser[]) {
    users[user] = await insertId(
      `INSERT INTO users (email, first_name, last_name, role) VALUES ($1, $2, $3, $4) RETURNING id`,
      [`hours-fixture-${user}-${suffix}@example.com`, user, 'Fixture', user === 'bruno' ? 'admin' : 'user'],
    )
  }

  const events = {
    published: await insertId(`INSERT INTO events (name, is_published) VALUES ($1, true) RETURNING id`, [
      `Heures fixture publié ${suffix}`,
    ]),
    draft: await insertId(`INSERT INTO events (name, is_published) VALUES ($1, false) RETURNING id`, [
      `Heures fixture brouillon ${suffix}`,
    ]),
  }

  const slots = {} as Record<FixtureSlot, string>
  for (const [key, spec] of Object.entries(SLOTS) as Array<[FixtureSlot, SlotSpec]>) {
    slots[key] = await insertId(
      `INSERT INTO slots (event_id, start_time, end_time, capacity, cancelled_at)
       VALUES ($1, ${spec.start}, ${spec.end}, 5, ${spec.cancelledAt ?? 'NULL'}) RETURNING id`,
      [events[spec.event]],
    )
  }

  const bookings = new Map<string, string>()
  for (const [user, userSlots] of Object.entries(BOOKINGS) as Array<[FixtureUser, FixtureSlot[]]>) {
    for (const slot of userSlots) {
      bookings.set(
        `${user}:${slot}`,
        await insertId(`INSERT INTO bookings (slot_id, user_id) VALUES ($1, $2) RETURNING id`, [slots[slot], users[user]]),
      )
    }
  }
  const bookingId = (user: FixtureUser, slot: FixtureSlot): string => {
    const id = bookings.get(`${user}:${slot}`)
    if (!id) throw new Error(`[hours-fixture] ${user} n'a pas de réservation sur ${slot}`)
    return id
  }

  for (const [user, slot] of ABSENCES) {
    await query(
      `UPDATE bookings SET is_absent = true, attendance_changed_at = $2, attendance_changed_by = $3 WHERE id = $1`,
      [bookingId(user, slot), ABSENCES_MARKED_AT, users.bruno],
    )
  }

  await query('DELETE FROM exercises')
  const exercises = {} as Record<FixtureExercise, string>
  for (const [key, spec] of Object.entries(EXERCISES) as Array<[FixtureExercise, ExerciseSpec]>) {
    exercises[key] = await insertId(
      `INSERT INTO exercises (name, starts_on, ends_on, is_reference) VALUES ($1, $2::date, $3::date, $4) RETURNING id`,
      [spec.name, spec.startsOn, spec.endsOn, spec.isReference],
    )
  }

  return { users, exercises, events, slots, bookingId }
}
