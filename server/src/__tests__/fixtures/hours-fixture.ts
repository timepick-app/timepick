import { query } from '../../db'

/**
 * Jeu de test partagé « Heures & présences » puis « Types d'heures et heures
 * déclarées » : vues `accountable_bookings` et `accountable_hours`,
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
export type FixtureHourType = 'default' | 'training'
export type FixtureEntry =
  | 'nextDay'
  | 'lastDay2330'
  | 'draftAttached'
  | 'byAdmin'
  | 'modifiedByAdmin'
  | 'byAdminThenSelf'
  | 'pending'
  | 'pendingNoExercise'
  | 'rejected'
  | 'rejectedNoExercise'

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
  /** Type propre au créneau ; absent = comme l'événement (type par défaut). */
  hourType?: FixtureHourType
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
  // dixième d'heure — rend observable la règle d'arrondi des totaux. Seul
  // créneau typé autrement que son événement (« training »).
  evening: { event: 'published', start: `'2026-05-20T16:00:00Z'`, end: `'2026-05-20T17:40:00Z'`, hourType: 'training' },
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

interface EntrySpec {
  user: FixtureUser
  hourType: FixtureHourType
  event: 'published' | 'draft' | null
  start: string
  end: string
  createdBy: FixtureUser
  updatedBy: FixtureUser
  /** Modifiée après création : `updated_at` = `created_at` + 1 jour. */
  modified?: boolean
  comment?: string
  /** Absent = validée. Refusée : par bruno, avec le motif `REJECTION_REASON`. */
  status?: 'pending' | 'rejected'
}

export const REJECTION_REASON = 'Horaires à vérifier'

/**
 * Heures déclarées du jeu, insérées directement (aucun contrôle de
 * chevauchement ici : elles n'en ont pas). Durées en minutes entre parenthèses.
 */
const ENTRIES: Record<FixtureEntry, EntrySpec> = {
  // 20/03/2026 22:00 → 21/03/2026 01:00 Paris (180) : finit le lendemain, sans événement.
  nextDay: {
    user: 'alice', hourType: 'training', event: null,
    start: '2026-03-20T21:00:00Z', end: '2026-03-21T00:00:00Z', createdBy: 'alice', updatedBy: 'alice',
  },
  // 31/08/2026 23:30 → 01/09/2026 00:15 Paris (45) : dernier jour de y2526, y reste.
  lastDay2330: {
    user: 'chloe', hourType: 'default', event: null,
    start: '2026-08-31T21:30:00Z', end: '2026-08-31T22:15:00Z', createdBy: 'chloe', updatedBy: 'chloe',
  },
  // 21/02/2026 10:00 → 12:00 Paris (120) : rattachée à l'événement non publié, compte quand même.
  draftAttached: {
    user: 'alice', hourType: 'default', event: 'draft',
    start: '2026-02-21T09:00:00Z', end: '2026-02-21T11:00:00Z', createdBy: 'alice', updatedBy: 'alice',
  },
  // 15/11/2025 14:00 → 16:30 Paris (150) : ajoutée par bruno (admin) pour denis.
  byAdmin: {
    user: 'denis', hourType: 'training', event: 'published',
    start: '2025-11-15T13:00:00Z', end: '2025-11-15T15:30:00Z', createdBy: 'bruno', updatedBy: 'bruno',
  },
  // 05/10/2024 09:00 → 10:00 Paris (60) : déclarée par alice, modifiée ensuite par bruno.
  modifiedByAdmin: {
    user: 'alice', hourType: 'training', event: null,
    start: '2024-10-05T07:00:00Z', end: '2024-10-05T08:00:00Z', createdBy: 'alice', updatedBy: 'bruno', modified: true,
  },
  // 11/04/2026 10:00 → 11:00 Paris (60) : ajoutée par bruno pour denis, puis
  // modifiée en dernier par denis lui-même — aucune trace d'administrateur.
  byAdminThenSelf: {
    user: 'denis', hourType: 'default', event: null,
    start: '2026-04-11T08:00:00Z', end: '2026-04-11T09:00:00Z', createdBy: 'bruno', updatedBy: 'denis', modified: true,
    comment: 'Rangement de la salle ; « clés » rendues',
  },
  // 18/04/2026 10:00 → 11:30 Paris (90) : en attente, dans y2526.
  pending: {
    user: 'alice', hourType: 'training', event: 'published', status: 'pending',
    start: '2026-04-18T08:00:00Z', end: '2026-04-18T09:30:00Z', createdBy: 'alice', updatedBy: 'alice',
  },
  // 06/06/2020 (30) : en attente, hors de tout exercice.
  pendingNoExercise: {
    user: 'alice', hourType: 'default', event: null, status: 'pending',
    start: '2020-06-06T08:00:00Z', end: '2020-06-06T08:30:00Z', createdBy: 'alice', updatedBy: 'alice',
  },
  // 25/04/2026 10:00 → 11:00 Paris (60) : refusée, dans y2526.
  rejected: {
    user: 'alice', hourType: 'default', event: null, status: 'rejected',
    start: '2026-04-25T08:00:00Z', end: '2026-04-25T09:00:00Z', createdBy: 'alice', updatedBy: 'alice',
  },
  // 13/06/2020 (120) : refusée, hors de tout exercice.
  rejectedNoExercise: {
    user: 'denis', hourType: 'training', event: null, status: 'rejected',
    start: '2020-06-13T08:00:00Z', end: '2020-06-13T10:00:00Z', createdBy: 'denis', updatedBy: 'denis',
  },
}

/** Minutes en attente par type et par exercice ; un membre ou un exercice absent vaut 0. */
export const EXPECTED_PENDING_BY_TYPE: Partial<Record<FixtureExercise, Partial<Record<FixtureUser, MinutesByType>>>> = {
  y2526: { alice: { default: 0, training: 90 } },
}

/** Minutes en attente par type depuis le début. */
export const EXPECTED_ALL_TIME_PENDING: Partial<Record<FixtureUser, { minutes: MinutesByType; entries: number }>> = {
  alice: { minutes: { default: 30, training: 90 }, entries: 2 },
}

/** Minutes non absentes par type d'heures (réservations et heures déclarées). */
export type MinutesByType = Record<FixtureHourType, number>

/**
 * Totaux par type attendus dans `accountable_hours`, par exercice ; un membre
 * absent de la table vaut 0 pour chaque type.
 */
export const EXPECTED_BY_TYPE: Record<FixtureExercise, Partial<Record<FixtureUser, MinutesByType>>> = {
  y2425: { alice: { default: 300, training: 60 } },
  y2526: {
    alice: { default: 150 + 2040 + 60 + 120, training: 180 },
    bruno: { default: 150 + 2040, training: 100 },
    chloe: { default: 45, training: 0 },
    denis: { default: 60, training: 150 },
  },
  t1: {
    alice: { default: 150, training: 0 },
    bruno: { default: 150, training: 0 },
    denis: { default: 0, training: 150 },
  },
  y2627: { alice: { default: 120, training: 0 } },
}

/** Totaux par type depuis le début (tous exercices). */
export const EXPECTED_ALL_TIME_BY_TYPE: Record<FixtureUser, MinutesByType> = {
  alice: { default: 300 + 150 + 2040 + 60 + 120 + 120, training: 180 + 60 },
  bruno: { default: 150 + 2040, training: 100 },
  chloe: { default: 45, training: 0 },
  denis: { default: 60, training: 150 },
}

/** Nombre d'heures déclarées validées par membre. */
export const EXPECTED_ENTRIES: Record<FixtureUser, number> = { alice: 3, bruno: 0, chloe: 1, denis: 2 }

export interface HoursFixture {
  users: Record<FixtureUser, string>
  exercises: Record<FixtureExercise, string>
  events: { published: string; draft: string }
  slots: Record<FixtureSlot, string>
  hourTypes: Record<FixtureHourType, string>
  entries: Record<FixtureEntry, string>
  /** Identifiant de la réservation de `user` sur `slot` ; lève si elle n'existe pas. */
  bookingId(user: FixtureUser, slot: FixtureSlot): string
}

/** Ligne attendue du tableau des heures (story 29.3b) : par type, réservations et heures déclarées. */
export interface TableRowExpectation {
  realizedSlots: number
  absences: number
  byType: MinutesByType
}

/**
 * Lignes attendues du tableau, par exercice : membres ayant une réservation
 * comptable (absences comprises, `EXPECTED_BY_EXERCISE`) OU une heure
 * déclarée (`EXPECTED_BY_TYPE`) dans l'exercice (FR101). `EXPECTED_BY_EXERCISE`
 * reste la vérité de `accountable_bookings`.
 */
export const EXPECTED_TABLE = Object.fromEntries(
  (Object.keys(EXPECTED_BY_EXERCISE) as FixtureExercise[]).map((exercise) => {
    const users = new Set([
      ...Object.keys(EXPECTED_BY_EXERCISE[exercise]),
      ...Object.keys(EXPECTED_BY_TYPE[exercise]),
    ]) as Set<FixtureUser>
    const rows = [...users].map((user) => {
      const bookings = EXPECTED_BY_EXERCISE[exercise][user]
      return [
        user,
        {
          realizedSlots: bookings?.realizedSlots ?? 0,
          absences: bookings?.absences ?? 0,
          byType: EXPECTED_BY_TYPE[exercise][user] ?? { default: 0, training: 0 },
        },
      ]
    })
    return [exercise, Object.fromEntries(rows)]
  }),
) as Record<FixtureExercise, Partial<Record<FixtureUser, TableRowExpectation>>>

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

  const hourTypes: Record<FixtureHourType, string> = {
    default: (await query<{ id: string }>('SELECT default_hour_type_id() AS id')).rows[0].id,
    training: await insertId(
      `INSERT INTO hour_types (name, code, color, position)
       VALUES ($1, (SELECT c FROM (SELECT chr(a) || chr(b) AS c FROM generate_series(65, 90) a, generate_series(65, 90) b) x WHERE NOT EXISTS (SELECT 1 FROM hour_types WHERE lower(code) = lower(x.c)) LIMIT 1), 'amber',
               (SELECT COALESCE(MAX(position), -1) + 1 FROM hour_types)) RETURNING id`,
      [`Formation fixture ${suffix}`],
    ),
  }

  const slots = {} as Record<FixtureSlot, string>
  for (const [key, spec] of Object.entries(SLOTS) as Array<[FixtureSlot, SlotSpec]>) {
    slots[key] = await insertId(
      `INSERT INTO slots (event_id, start_time, end_time, capacity, cancelled_at, hour_type_id)
       VALUES ($1, ${spec.start}, ${spec.end}, 5, ${spec.cancelledAt ?? 'NULL'}, $2) RETURNING id`,
      [events[spec.event], spec.hourType ? hourTypes[spec.hourType] : null],
    )
  }

  const entries = {} as Record<FixtureEntry, string>
  for (const [key, spec] of Object.entries(ENTRIES) as Array<[FixtureEntry, EntrySpec]>) {
    entries[key] = await insertId(
      `INSERT INTO hour_entries
         (user_id, hour_type_id, event_id, start_time, end_time, created_by, updated_by, created_at, updated_at, comment,
          status, reviewed_by, reviewed_at, rejection_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW() + ($8::int * INTERVAL '1 day'), $9,
               $10, $11, CASE WHEN $10 = 'rejected' THEN NOW() END, $12) RETURNING id`,
      [
        users[spec.user],
        hourTypes[spec.hourType],
        spec.event ? events[spec.event] : null,
        spec.start,
        spec.end,
        users[spec.createdBy],
        users[spec.updatedBy],
        spec.modified ? 1 : 0,
        spec.comment ?? null,
        spec.status ?? 'validated',
        spec.status === 'rejected' ? users.bruno : null,
        spec.status === 'rejected' ? REJECTION_REASON : null,
      ],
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

  return { users, exercises, events, slots, hourTypes, entries, bookingId }
}
