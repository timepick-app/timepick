import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import type { HoursTable, MemberHoursRow, MyHours } from '@timepick/shared'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import { hoursByTypeSql, memberHoursSql } from '../../services/hours.service'
import { DEFAULT_ORG_TIMEZONE, setOrgTimezone, startsInExerciseSql } from '../../utils/orgTimezone'
import {
  seedHoursFixture,
  EXPECTED_ACCOUNTABLE,
  EXPECTED_ALL_TIME_BY_TYPE,
  EXPECTED_ALL_TIME_PENDING,
  EXPECTED_BY_EXERCISE,
  EXPECTED_ENTRIES,
  EXPECTED_TABLE,
  type FixtureExercise,
  type FixtureSlot,
  type FixtureUser,
  type HoursFixture,
  type MinutesByType,
} from '../fixtures/hours-fixture'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

/**
 * Tableau des heures par membre (story 27.3) : `GET /api/admin/hours`.
 * Tout le jeu (`hours-fixture`) vit dans une transaction rollbackée par test.
 */
describe('GET /api/admin/hours — tableau des heures', () => {
  let fx: HoursFixture

  const tokenFor = (user: FixtureUser) =>
    jwt.sign({ ...sessionClaims(), userId: fx.users[user], role: user === 'bruno' ? 'admin' : 'user' }, JWT_SECRET, { expiresIn: '1h' })

  const getHours = (exerciseId?: string) =>
    request(testServer())
      .get('/api/admin/hours')
      .query(exerciseId === undefined ? {} : { exerciseId })
      .set('Authorization', `Bearer ${tokenFor('bruno')}`)

  /** Lignes du jeu, indexées par membre (la base de test peut contenir d'autres comptes). */
  function fixtureRows(table: HoursTable): Partial<Record<FixtureUser, MemberHoursRow>> {
    const byUser: Partial<Record<FixtureUser, MemberHoursRow>> = {}
    for (const row of table.rows) {
      const user = (Object.keys(fx.users) as FixtureUser[]).find((key) => fx.users[key] === row.userId)
      if (user) byUser[user] = row
    }
    return byUser
  }

  /** Minutes d'une ligne par type du jeu ; vérifie au passage l'ordre des totaux (AD-5). */
  function byType(table: HoursTable, row: MemberHoursRow): MinutesByType {
    expect(row.totals.map((t) => t.hourTypeId)).toEqual(table.hourTypes.map((t) => t.id))
    const minutesOf = (id: string) => row.totals.find((t) => t.hourTypeId === id)?.total.minutes ?? NaN
    return { default: minutesOf(fx.hourTypes.default), training: minutesOf(fx.hourTypes.training) }
  }

  beforeEach(async () => {
    await startTestTransaction()
    fx = await seedHoursFixture()
  })

  afterEach(async () => {
    await rollbackTestTransaction()
  })

  it.each(Object.keys(EXPECTED_TABLE) as FixtureExercise[])(
    'donne les totaux par type attendus du jeu partagé pour l’exercice %s',
    async (exercise) => {
      const res = await getHours(fx.exercises[exercise])

      expect(res.status).toBe(200)
      const table = res.body.data as HoursTable
      expect(table.exercise?.id).toBe(fx.exercises[exercise])

      const actual = Object.fromEntries(
        Object.entries(fixtureRows(table)).map(([user, row]) => [
          user,
          { realizedSlots: row.realizedSlots, absences: row.absences, byType: byType(table, row) },
        ]),
      )
      expect(actual).toEqual(EXPECTED_TABLE[exercise])
    },
  )

  it('liste les types existants dans l’ordre position puis création (AD-5)', async () => {
    const table = (await getHours(fx.exercises.y2526)).body.data as HoursTable

    const ids = table.hourTypes.map((t) => t.id)
    // `training` est créé par le jeu après le type par défaut de la migration.
    expect(ids.indexOf(fx.hourTypes.default)).toBeGreaterThanOrEqual(0)
    expect(ids.indexOf(fx.hourTypes.default)).toBeLessThan(ids.indexOf(fx.hourTypes.training))
    expect(table.hourTypes.find((t) => t.id === fx.hourTypes.default)).toMatchObject({ isDefault: true })
  })

  it("sans exerciseId, résout l'exercice de référence et range le créneau de 23h30 Paris dans son dernier jour", async () => {
    const res = await getHours()

    expect(res.status).toBe(200)
    const table = res.body.data as HoursTable
    expect(table.exercise).toMatchObject({
      id: fx.exercises.y2526,
      name: '2025-2026',
      startsOn: '2025-09-01',
      endsOn: '2026-08-31',
      isReference: true,
    })
    // alice : autumn 150 + multiDay 2040 + lastDay2330 60 + heure déclarée draftAttached 120 ;
    // firstDayNext (00h30 le lendemain) exclu.
    expect(byType(table, fixtureRows(table).alice!).default).toBe(150 + 2040 + 60 + 120)
  })

  it('expose prénom, nom et un HoursTotal par type en heures décimales à deux chiffres, zéros compris', async () => {
    const table = (await getHours(fx.exercises.y2526)).body.data as HoursTable
    const expected: Record<string, { minutes: number; hours: number }> = {
      [fx.hourTypes.default]: { minutes: 2190, hours: 36.5 },
      // 100 min = 1,666… h : la vue garde les minutes, l'heure en dérive.
      [fx.hourTypes.training]: { minutes: 100, hours: 1.67 },
    }

    expect(fixtureRows(table).bruno).toEqual({
      userId: fx.users.bruno,
      firstName: 'bruno',
      lastName: 'Fixture',
      realizedSlots: 3,
      totals: table.hourTypes.map((t) => ({ hourTypeId: t.id, total: expected[t.id] ?? { minutes: 0, hours: 0 } })),
      absences: 0,
    })
  })

  it('inclut l’administrateur inscrit, le membre à 0 h n’ayant que des absences et celui n’ayant que des heures déclarées', async () => {
    // chloe n'a plus que son absence : sa seule heure déclarée est retirée.
    await query('DELETE FROM hour_entries WHERE id = $1', [fx.entries.lastDay2330])

    const table = (await getHours(fx.exercises.y2526)).body.data as HoursTable
    const rows = fixtureRows(table)

    expect(rows.bruno).toBeDefined()
    expect(rows.chloe).toMatchObject({ realizedSlots: 0, absences: 1 })
    expect(byType(table, rows.chloe!)).toEqual({ default: 0, training: 0 })
    expect(rows.denis).toMatchObject({ realizedSlots: 0, absences: 0 })
    expect(byType(table, rows.denis!)).toEqual({ default: 60, training: 150 })
  })

  it('n’inclut jamais celui qui n’a ni réservation comptable ni heure déclarée dans l’exercice', async () => {
    // chloe : absence du 10/01/2026 et heure du 31/08/2026, hors de T1.
    const table = (await getHours(fx.exercises.t1)).body.data as HoursTable

    expect(table.rows.some((row) => row.userId === fx.users.chloe)).toBe(false)
  })

  it('ordonne par nom puis prénom, noms absents en dernier', async () => {
    // Le nom prime sur le prénom (bruno avant alice), un nom absent passe après tous les autres.
    await query(`UPDATE users SET last_name = 'Zola' WHERE id = $1`, [fx.users.alice])
    await query(`UPDATE users SET last_name = 'Abel' WHERE id = $1`, [fx.users.bruno])
    await query(`UPDATE users SET last_name = NULL WHERE id = $1`, [fx.users.chloe])

    const res = await getHours(fx.exercises.y2526)

    const fixtureIds = new Set(Object.values(fx.users))
    const order = (res.body.data as HoursTable).rows.filter((row) => fixtureIds.has(row.userId)).map((row) => row.userId)
    expect(order).toEqual([fx.users.bruno, fx.users.denis, fx.users.alice, fx.users.chloe])
  })

  it('sans exercice de référence, répond exercise: null et aucune ligne', async () => {
    await query('UPDATE exercises SET is_reference = false')

    const res = await getHours()

    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ exercise: null, rows: [] })
    expect((res.body.data as HoursTable).hourTypes.map((t) => t.id)).toContain(fx.hourTypes.training)
  })

  it('sans aucun exercice, répond exercise: null et aucune ligne', async () => {
    await query('DELETE FROM exercises')

    const res = await getHours()

    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ exercise: null, rows: [] })
  })

  it.each([
    ['inconnu', '00000000-0000-4000-8000-000000000000'],
    ['mal formé', 'pas-un-uuid'],
  ])('répond 404 EXERCISE_NOT_FOUND pour un exerciseId %s', async (_label, exerciseId) => {
    const res = await getHours(exerciseId)

    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('EXERCISE_NOT_FOUND')
  })

  it('est réservé aux administrateurs', async () => {
    const res = await request(testServer()).get('/api/admin/hours').set('Authorization', `Bearer ${tokenFor('alice')}`)

    expect(res.status).toBe(403)
  })

  describe('GET /api/admin/hours/export — CSV synthèse et détail', () => {
    const getExport = (params: Record<string, string>, user: FixtureUser = 'bruno') =>
      request(testServer())
        .get('/api/admin/hours/export')
        .query(params)
        .set('Authorization', `Bearer ${tokenFor(user)}`)

    /** CSV `;` (RFC 4180 : champ entre guillemets, guillemets doublés), BOM ôté. */
    function parseCsv(text: string): string[][] {
      expect(text.startsWith('\uFEFF')).toBe(true)
      const body = text.slice(1)
      const rows: string[][] = []
      let row: string[] = []
      let field = ''
      let quoted = false
      for (let i = 0; i < body.length; i++) {
        const char = body[i]
        if (quoted) {
          if (char !== '"') field += char
          else if (body[i + 1] === '"') {
            field += '"'
            i++
          } else quoted = false
        } else if (char === '"') quoted = true
        else if (char === ';') {
          row.push(field)
          field = ''
        } else if (char === '\n') {
          row.push(field)
          rows.push(row)
          row = []
          field = ''
        } else field += char
      }
      row.push(field)
      rows.push(row)
      return rows
    }

    /** Lignes du CSV en objets indexés par l'en-tête. */
    function records(text: string): Array<Record<string, string>> {
      const [header, ...rows] = parseCsv(text)
      return rows.map((cells) => {
        expect(cells).toHaveLength(header.length)
        return Object.fromEntries(header.map((name, i) => [name, cells[i]]))
      })
    }

    /** Lignes des membres du jeu (la base de test peut contenir d'autres comptes). */
    function fixtureRecords(text: string): Array<Record<string, string>> {
      const users = Object.keys(fx.users)
      return records(text).filter((r) => r['Nom'] === 'Fixture' && users.includes(r['Prénom']))
    }

    /** Types existants, dans l'ordre, et noms des deux types du jeu. */
    async function hourTypeNames() {
      const table = (await getHours(fx.exercises.y2526)).body.data as HoursTable
      const nameOf = (id: string) => table.hourTypes.find((t) => t.id === id)?.name ?? ''
      return {
        all: table.hourTypes.map((t) => t.name),
        default: nameOf(fx.hourTypes.default),
        training: nameOf(fx.hourTypes.training),
      }
    }

    /** En-tête de la synthèse : minutes et heures par type, entre créneaux réalisés et absences. */
    const summaryHeader = (typeLabels: string[]) => [
      'Exercice',
      'Prénom',
      'Nom',
      'Créneaux réalisés',
      ...typeLabels.flatMap((label) => [`${label} (minutes)`, `${label} (heures)`]),
      'Absences',
    ]
    const DETAIL_HEADER = [
      'Exercice',
      'Prénom',
      'Nom',
      'Origine',
      'Type',
      'Événement',
      'Début',
      'Fin',
      'Durée (minutes)',
      'Durée (heures)',
      'Présence',
      'Commentaire',
    ]

    const decimal = (cell: string | undefined) => Number((cell ?? '0').replace(',', '.'))

    it.each(Object.keys(EXPECTED_TABLE) as FixtureExercise[])(
      'NFR-HD1 — exercice %s : par type, tableau = synthèse = somme du détail = /api/me/hours, pour chaque membre',
      async (exercise) => {
        const exerciseId = fx.exercises[exercise]
        const tableBody = (await getHours(exerciseId)).body.data as HoursTable
        const table = fixtureRows(tableBody)
        const summary = fixtureRecords((await getExport({ exerciseId, format: 'summary' })).text)
        const detail = fixtureRecords((await getExport({ exerciseId, format: 'detail' })).text)
        const names = await hourTypeNames()
        const types = ['default', 'training'] as const

        const members = Object.keys(EXPECTED_TABLE[exercise]) as FixtureUser[]
        expect(summary.map((r) => r['Prénom']).sort()).toEqual([...members].sort())
        expect(new Set(detail.map((r) => r['Prénom']))).toEqual(new Set(members))
        expect([...summary, ...detail].every((r) => r['Exercice'] === tableBody.exercise?.name)).toBe(true)

        for (const user of Object.keys(fx.users) as FixtureUser[]) {
          const expected = EXPECTED_TABLE[exercise][user]?.byType ?? { default: 0, training: 0 }
          const tableRow = table[user]
          const [summaryRow] = summary.filter((r) => r['Prénom'] === user)
          const lines = detail.filter((r) => r['Prénom'] === user && r['Présence'] !== 'Absent')
          const me = (
            await request(testServer())
              .get('/api/me/hours')
              .query({ exerciseId })
              .set('Authorization', `Bearer ${tokenFor(user)}`)
          ).body.data as MyHours

          const read = (minutesOf: (type: (typeof types)[number]) => number) =>
            Object.fromEntries(types.map((type) => [type, minutesOf(type)]))
          const tableTotal = (type: (typeof types)[number]) =>
            tableRow?.totals.find((t) => t.hourTypeId === fx.hourTypes[type])?.total ?? { minutes: 0, hours: 0 }

          expect({
            user,
            table: read((type) => tableTotal(type).minutes),
            summary: read((type) => Number(summaryRow?.[`${names[type]} (minutes)`] ?? 0)),
            detail: read((type) =>
              lines.filter((r) => r['Type'] === names[type]).reduce((sum, r) => sum + Number(r['Durée (minutes)']), 0),
            ),
            me: read((type) => me.totals.find((t) => t.hourTypeId === fx.hourTypes[type])?.total.minutes ?? NaN),
          }).toEqual({ user, table: expected, summary: expected, detail: expected, me: expected })

          for (const type of types) {
            expect(decimal(summaryRow?.[`${names[type]} (heures)`])).toBe(tableTotal(type).hours)
          }
        }
      },
    )

    // Part « réservations » de l'Epic 27 : créneaux et absences du tableau,
    // de la synthèse et du détail. Mon agenda lit `/api/me/hours`, comparé par
    // type par NFR-HD1.
    it.each(Object.keys(EXPECTED_BY_EXERCISE) as FixtureExercise[])(
      'NFR-HP1 — exercice %s : lignes « Créneau » du détail = créneaux et absences du tableau et de la synthèse, pour chaque membre',
      async (exercise) => {
        const exerciseId = fx.exercises[exercise]
        const table = fixtureRows((await getHours(exerciseId)).body.data as HoursTable)
        const summary = fixtureRecords((await getExport({ exerciseId, format: 'summary' })).text)
        const detail = fixtureRecords((await getExport({ exerciseId, format: 'detail' })).text)

        for (const user of Object.keys(fx.users) as FixtureUser[]) {
          const [summaryRow] = summary.filter((r) => r['Prénom'] === user)
          const lines = detail.filter((r) => r['Prénom'] === user && r['Origine'] === 'Créneau')
          const present = lines.filter((r) => r['Présence'] === 'Présent')
          const absent = lines.filter((r) => r['Présence'] === 'Absent')
          const presentMinutes = present.reduce((sum, r) => sum + Number(r['Durée (minutes)']), 0)
          expect({
            user,
            minutes: presentMinutes,
            slots: [present.length, table[user]?.realizedSlots ?? 0, Number(summaryRow?.['Créneaux réalisés'] ?? 0)],
            absences: [absent.length, table[user]?.absences ?? 0, Number(summaryRow?.['Absences'] ?? 0)],
          }).toEqual({
            user,
            minutes: EXPECTED_BY_EXERCISE[exercise][user]?.minutes ?? 0,
            slots: Array(3).fill(present.length),
            absences: Array(3).fill(absent.length),
          })
        }
      },
    )

    it('synthèse : en-tête par type, nom de l’exercice, heures décimales à virgule, fichier nommé et daté', async () => {
      const res = await getExport({ exerciseId: fx.exercises.y2526, format: 'summary' })
      const names = await hourTypeNames()

      expect(res.status).toBe(200)
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8')
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="heures_synthese_2025_2026_\d{4}-\d{2}-\d{2}\.csv"$/,
      )
      expect(parseCsv(res.text)[0]).toEqual(summaryHeader(names.all))

      const byUser = Object.fromEntries(fixtureRecords(res.text).map((r) => [r['Prénom'], r]))
      expect(byUser.bruno).toMatchObject({
        Exercice: '2025-2026',
        Prénom: 'bruno',
        Nom: 'Fixture',
        'Créneaux réalisés': '3',
        [`${names.default} (minutes)`]: '2190',
        [`${names.default} (heures)`]: '36,50',
        [`${names.training} (minutes)`]: '100',
        [`${names.training} (heures)`]: '1,67',
        Absences: '0',
      })
      // Aucune colonne tous types confondus (AD-5).
      expect(parseCsv(res.text)[0]).not.toContain('Heures réalisées (minutes)')
      expect(byUser.chloe).toMatchObject({
        [`${names.default} (minutes)`]: '45',
        [`${names.training} (minutes)`]: '0',
        [`${names.training} (heures)`]: '0,00',
        Absences: '1',
      })
    })

    it('un seul type : synthèse en « Heures réalisées », détail sans colonne Type (D5)', async () => {
      await query('UPDATE slots SET hour_type_id = NULL WHERE hour_type_id = $1', [fx.hourTypes.training])
      await query('UPDATE hour_entries SET hour_type_id = $2 WHERE hour_type_id = $1', [
        fx.hourTypes.training,
        fx.hourTypes.default,
      ])
      await query('DELETE FROM hour_types WHERE id <> $1', [fx.hourTypes.default])

      const summary = await getExport({ exerciseId: fx.exercises.y2526, format: 'summary' })
      const detail = await getExport({ exerciseId: fx.exercises.y2526, format: 'detail' })

      expect(parseCsv(summary.text)[0]).toEqual(summaryHeader(['Heures réalisées']))
      expect(fixtureRecords(summary.text).find((r) => r['Prénom'] === 'bruno')).toMatchObject({
        'Heures réalisées (minutes)': '2290',
        'Heures réalisées (heures)': '38,17',
      })
      expect(parseCsv(detail.text)[0]).toEqual(DETAIL_HEADER.filter((name) => name !== 'Type'))

      const table = (await getHours(fx.exercises.y2526)).body.data as HoursTable
      expect(table.hourTypes.map((t) => t.id)).toEqual([fx.hourTypes.default])
      expect(fixtureRows(table).bruno?.totals).toEqual([
        { hourTypeId: fx.hourTypes.default, total: { minutes: 2290, hours: 38.17 } },
      ])
    })

    it('détail : une ligne par réservation comptable et par heure déclarée, origine, type, dates en heure de Paris', async () => {
      const res = await getExport({ exerciseId: fx.exercises.y2526, format: 'detail' })
      const names = await hourTypeNames()

      expect(res.status).toBe(200)
      expect(res.headers['content-disposition']).toMatch(/filename="heures_detail_2025_2026_\d{4}-\d{2}-\d{2}\.csv"/)
      expect(parseCsv(res.text)[0]).toEqual(DETAIL_HEADER)

      const alice = fixtureRecords(res.text).filter((r) => r['Prénom'] === 'alice')
      expect(
        alice.filter((r) => r['Origine'] === 'Créneau').every((r) => r['Événement'].startsWith('Heures fixture publié ')),
      ).toBe(true)
      // Ordre par début ; heure d'été (UTC+2) en octobre et août, d'hiver (UTC+1) de janvier à mars.
      // Une heure déclarée n'a pas de présence.
      expect(
        alice.map((r) => [r['Origine'], r['Type'], r['Début'], r['Fin'], r['Durée (minutes)'], r['Durée (heures)'], r['Présence']]),
      ).toEqual([
        ['Créneau', names.default, '04/10/2025 10:00', '04/10/2025 12:30', '150', '2,50', 'Présent'],
        ['Créneau', names.default, '10/01/2026 10:00', '10/01/2026 13:30', '210', '3,50', 'Absent'],
        ['Déclaration', names.default, '21/02/2026 10:00', '21/02/2026 12:00', '120', '2,00', ''],
        ['Créneau', names.default, '14/03/2026 08:00', '15/03/2026 18:00', '2040', '34,00', 'Présent'],
        ['Déclaration', names.training, '20/03/2026 22:00', '21/03/2026 01:00', '180', '3,00', ''],
        ['Créneau', names.default, '31/08/2026 23:30', '01/09/2026 00:30', '60', '1,00', 'Présent'],
      ])
      // Heure déclarée rattachée à l'événement non publié : son nom ; sans événement : vide.
      expect(alice[2]['Événement']).toMatch(/^Heures fixture brouillon /)
      expect(alice[4]['Événement']).toBe('')
      const brunoEvening = fixtureRecords(res.text).find(
        (r) => r['Prénom'] === 'bruno' && r['Début'] === '20/05/2026 18:00',
      )
      expect(brunoEvening).toMatchObject({
        Type: names.training,
        Fin: '20/05/2026 19:40',
        'Durée (minutes)': '100',
        'Durée (heures)': '1,67',
      })

      // Une ligne par heure déclarée de l'exercice (la sixième, de 2024, est dans y2425).
      const declared = fixtureRecords(res.text).filter((r) => r['Origine'] === 'Déclaration')
      expect(declared.map((r) => [r['Prénom'], r['Début']]).sort()).toEqual(
        [
          ['alice', '20/03/2026 22:00'],
          ['alice', '21/02/2026 10:00'],
          ['chloe', '31/08/2026 23:30'],
          ['denis', '15/11/2025 14:00'],
          ['denis', '11/04/2026 10:00'],
        ].sort(),
      )
      expect(declared.find((r) => r['Début'] === '11/04/2026 10:00')?.['Commentaire']).toBe(
        'Rangement de la salle ; « clés » rendues',
      )
      expect(fixtureRecords(res.text).filter((r) => r['Origine'] === 'Créneau').every((r) => r['Commentaire'] === '')).toBe(
        true,
      )
    })

    it('fuseau réglé America/Toronto : bornes d’exercice et dates du détail suivent le fuseau', async () => {
      // Story 28.1. Toronto est en heure d'été du 08/03 au 01/11/2026. Le
      // créneau `firstDayNext` (01/09/2026 00:30 Paris) commence le 31/08 à
      // 18h30 à Toronto : il rejoint y2526 et quitte y2627.
      setOrgTimezone('America/Toronto')
      try {
        const res = await getExport({ exerciseId: fx.exercises.y2526, format: 'detail' })
        expect(res.status).toBe(200)
        const alice = fixtureRecords(res.text).filter((r) => r['Prénom'] === 'alice' && r['Origine'] === 'Créneau')
        expect(alice.map((r) => [r['Début'], r['Fin'], r['Durée (minutes)'], r['Présence']])).toEqual([
          ['04/10/2025 04:00', '04/10/2025 06:30', '150', 'Présent'],
          ['10/01/2026 04:00', '10/01/2026 07:30', '210', 'Absent'],
          ['14/03/2026 03:00', '15/03/2026 13:00', '2040', 'Présent'],
          ['31/08/2026 17:30', '31/08/2026 18:30', '60', 'Présent'],
          ['31/08/2026 18:30', '31/08/2026 20:30', '120', 'Présent'],
        ])
        // Jamais la mention d'interface FR86 (« Heures de Toronto ») dans un export.
        expect(res.text).not.toContain('Heures de Toronto')

        const table = (await getHours(fx.exercises.y2526)).body.data as HoursTable
        expect(fixtureRows(table).alice).toMatchObject({ realizedSlots: 4 })
        // Réservations 150 + 2040 + 60 + 120 et heure déclarée draftAttached 120 ; nextDay en formation.
        expect(byType(table, fixtureRows(table).alice!)).toEqual({ default: 150 + 2040 + 60 + 120 + 120, training: 180 })
        const next = (await getHours(fx.exercises.y2627)).body.data as HoursTable
        expect(fixtureRows(next).alice).toBeUndefined()

        // Mon agenda et Mes heures (`/api/me/hours`) : mêmes totaux par type que le tableau, dans le même fuseau.
        const meTotals = async (exerciseId: string) => {
          const me = (
            await request(testServer())
              .get('/api/me/hours')
              .query({ exerciseId })
              .set('Authorization', `Bearer ${tokenFor('alice')}`)
          ).body.data as MyHours
          return Object.fromEntries(
            (['default', 'training'] as const).map((type) => [
              type,
              me.totals.find((t) => t.hourTypeId === fx.hourTypes[type])?.total.minutes,
            ]),
          )
        }
        expect(await meTotals(fx.exercises.y2526)).toEqual({ default: 150 + 2040 + 60 + 120 + 120, training: 180 })
        expect(await meTotals(fx.exercises.y2627)).toEqual({ default: 0, training: 0 })
      } finally {
        setOrgTimezone(DEFAULT_ORG_TIMEZONE)
      }
    })

    it("le créneau à cheval sur deux exercices n'apparaît que dans celui où il commence", async () => {
      const slots = async (exerciseId: string) =>
        fixtureRecords((await getExport({ exerciseId, format: 'detail' })).text).filter((r) => r['Origine'] === 'Créneau')

      expect((await slots(fx.exercises.y2425)).map((r) => [r['Début'], r['Fin']])).toEqual([
        ['31/08/2025 22:00', '01/09/2025 03:00'],
      ])
      expect((await slots(fx.exercises.y2627)).map((r) => [r['Début'], r['Fin']])).toEqual([
        ['01/09/2026 00:30', '01/09/2026 02:30'],
      ])
    })

    it.each(['summary', 'detail'])("l'export %s ne contient ni adresse e-mail ni auteur (AD-8)", async (format) => {
      const res = await getExport({ exerciseId: fx.exercises.y2526, format })

      const [header] = parseCsv(res.text)
      expect(header.some((name) => /mail|auteur|marqu|ajout|modifi/i.test(name))).toBe(false)
      // Les adresses du jeu sont `hours-fixture-<membre>-…@example.com`.
      expect(res.text).not.toMatch(/@|hours-fixture-/)
      // L'absence de chloé, marquée par bruno, ne porte que « Absent » ; les
      // heures de denis, ajoutées par bruno, ne le nomment pas.
      for (const r of fixtureRecords(res.text).filter((r) => ['chloe', 'denis'].includes(r['Prénom']))) {
        expect(Object.values(r)).not.toContain('bruno')
      }
    })

    it('échappe un nom, un événement ou un commentaire contenant « ; », des guillemets ou un saut de ligne', async () => {
      await query(`UPDATE users SET last_name = $2 WHERE id = $1`, [fx.users.alice, 'Dupont; "la Grande"'])
      await query(`UPDATE events SET name = $2 WHERE id = $1`, [fx.events.published, 'Fête "d\'été"; buvette'])
      await query(`UPDATE hour_entries SET comment = $2 WHERE id = $1`, [fx.entries.nextDay, 'Atelier\n"vélo"; suite'])
      const names = await hourTypeNames()

      const summary = await getExport({ exerciseId: fx.exercises.y2526, format: 'summary' })
      const detail = await getExport({ exerciseId: fx.exercises.y2526, format: 'detail' })

      expect(summary.text).toContain(';"Dupont; ""la Grande""";')
      expect(detail.text).toContain(';"Fête ""d\'été""; buvette";')
      expect(detail.text).toContain(';"Atelier\n""vélo""; suite"')
      const aliceSummary = records(summary.text).filter((r) => r['Nom'] === 'Dupont; "la Grande"')
      expect(aliceSummary).toHaveLength(1)
      expect(aliceSummary[0][`${names.default} (minutes)`]).toBe(String(150 + 2040 + 60 + 120))
      const aliceDetail = records(detail.text).filter((r) => r['Nom'] === 'Dupont; "la Grande"')
      expect(aliceDetail.filter((r) => r['Origine'] === 'Créneau')).toHaveLength(4)
      expect(
        aliceDetail.filter((r) => r['Origine'] === 'Créneau').every((r) => r['Événement'] === 'Fête "d\'été"; buvette'),
      ).toBe(true)
      expect(aliceDetail.find((r) => r['Début'] === '20/03/2026 22:00')?.['Commentaire']).toBe('Atelier\n"vélo"; suite')
    })

    it('suit l’ordre du tableau : nom, prénom, noms absents en dernier, puis début', async () => {
      await query(`UPDATE users SET last_name = 'Zola' WHERE id = $1`, [fx.users.alice])
      await query(`UPDATE users SET last_name = 'Abel' WHERE id = $1`, [fx.users.bruno])
      await query(`UPDATE users SET last_name = NULL WHERE id = $1`, [fx.users.chloe])
      const byFirstName = (text: string) =>
        records(text).filter((r) => Object.keys(fx.users).includes(r['Prénom']))

      const summary = byFirstName((await getExport({ exerciseId: fx.exercises.y2526, format: 'summary' })).text)
      const detail = byFirstName((await getExport({ exerciseId: fx.exercises.y2526, format: 'detail' })).text)

      expect(summary.map((r) => r['Prénom'])).toEqual(['bruno', 'denis', 'alice', 'chloe'])
      expect(detail.map((r) => [r['Prénom'], r['Début']])).toEqual([
        ['bruno', '04/10/2025 10:00'],
        ['bruno', '14/03/2026 08:00'],
        ['bruno', '20/05/2026 18:00'],
        ['denis', '15/11/2025 14:00'],
        ['denis', '11/04/2026 10:00'],
        ['alice', '04/10/2025 10:00'],
        ['alice', '10/01/2026 10:00'],
        ['alice', '21/02/2026 10:00'],
        ['alice', '14/03/2026 08:00'],
        ['alice', '20/03/2026 22:00'],
        ['alice', '31/08/2026 23:30'],
        ['chloe', '10/01/2026 10:00'],
        ['chloe', '31/08/2026 23:30'],
      ])
    })

    it('neutralise une valeur lisible comme formule par un tableur (injection CSV)', async () => {
      await query(`UPDATE users SET first_name = $2, last_name = $3 WHERE id = $1`, [
        fx.users.alice,
        '=HYPERLINK("http://example.com";"clic")',
        '+33',
      ])
      await query(`UPDATE users SET last_name = $2 WHERE id = $1`, [fx.users.bruno, '-Martin'])
      await query(`UPDATE events SET name = $2 WHERE id = $1`, [fx.events.published, '@SUM(1)'])
      await query(`UPDATE hour_types SET name = $2 WHERE id = $1`, [fx.hourTypes.training, '=CMD()'])
      await query(`UPDATE hour_entries SET comment = $2 WHERE id = $1`, [fx.entries.byAdmin, '-2+3'])

      const summaryText = (await getExport({ exerciseId: fx.exercises.y2526, format: 'summary' })).text
      const summary = records(summaryText)
      const detail = records((await getExport({ exerciseId: fx.exercises.y2526, format: 'detail' })).text)

      const alice = summary.find((r) => r['Nom'] === "'+33")
      expect(alice?.['Prénom']).toBe(`'=HYPERLINK("http://example.com";"clic")`)
      expect(summary.some((r) => r['Nom'] === "'-Martin")).toBe(true)
      // Le nom d'un type passe aussi par la neutralisation, jusque dans l'en-tête.
      expect(parseCsv(summaryText)[0]).toEqual(expect.arrayContaining(["'=CMD() (minutes)", "'=CMD() (heures)"]))
      const fixtureDetail = detail.filter((r) => ["'+33", "'-Martin", 'Fixture'].includes(r['Nom']))
      const slotLines = fixtureDetail.filter((r) => r['Origine'] === 'Créneau')
      expect(slotLines.length).toBeGreaterThan(0)
      expect(slotLines.every((r) => r['Événement'] === "'@SUM(1)")).toBe(true)
      expect(fixtureDetail.some((r) => r['Type'] === "'=CMD()")).toBe(true)
      expect(fixtureDetail.some((r) => r['Commentaire'] === "'-2+3")).toBe(true)
      // Aucune cellule texte ne commence par un déclencheur de formule.
      for (const r of [...summary, ...detail]) {
        for (const name of ['Exercice', 'Prénom', 'Nom', 'Type', 'Événement', 'Commentaire']) {
          expect(r[name] ?? '').not.toMatch(/^[=+\-@\t\r]/)
        }
      }
    })

    it('met entre guillemets un champ contenant un retour chariot isolé', async () => {
      await query(`UPDATE users SET last_name = $2 WHERE id = $1`, [fx.users.alice, 'Du\rpont'])

      const res = await getExport({ exerciseId: fx.exercises.y2526, format: 'summary' })

      expect(res.text).toContain(';"Du\rpont";')
    })

    it("sans exerciseId, exporte l'exercice de référence", async () => {
      const res = await getExport({ format: 'summary' })

      expect(res.status).toBe(200)
      expect(res.headers['content-disposition']).toMatch(/heures_synthese_2025_2026_/)
      const rows = fixtureRecords(res.text)
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.every((r) => r['Exercice'] === '2025-2026')).toBe(true)
    })

    it('sans exerciseId ni exercice de référence, répond 404 EXERCISE_NOT_FOUND', async () => {
      await query('UPDATE exercises SET is_reference = false')

      const res = await getExport({ format: 'detail' })

      expect(res.status).toBe(404)
      expect(res.body.error).toEqual({
        code: 'EXERCISE_NOT_FOUND',
        message: "Aucun exercice de référence n'est désigné : précisez l'exercice à exporter.",
      })
    })

    it.each([
      ['inconnu', '00000000-0000-4000-8000-000000000000'],
      ['mal formé', 'pas-un-uuid'],
    ])('répond 404 EXERCISE_NOT_FOUND pour un exerciseId %s', async (_label, exerciseId) => {
      const res = await getExport({ exerciseId, format: 'summary' })

      expect(res.status).toBe(404)
      expect(res.body.error.code).toBe('EXERCISE_NOT_FOUND')
    })

    it.each([
      ['absent', {}],
      ['inconnu', { format: 'xlsx' }],
    ])('répond 400 VALIDATION_ERROR pour un format %s', async (_label, params) => {
      const res = await getExport({ exerciseId: fx.exercises.y2526, ...params })

      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
    })

    it('est réservé aux administrateurs', async () => {
      const res = await getExport({ exerciseId: fx.exercises.y2526, format: 'summary' }, 'alice')

      expect(res.status).toBe(403)
    })
  })

  describe('GET /api/admin/hours/impact — heures perdues par une suppression', () => {
    const getImpact = (params: Record<string, string>, user: FixtureUser = 'bruno') =>
      request(testServer())
        .get('/api/admin/hours/impact')
        .query(params)
        .set('Authorization', `Bearer ${tokenFor(user)}`)

    /** `HoursTotal` d'un nombre de minutes : `hours` suit la règle `ROUND(minutes / 60.0, 2)`. */
    const totalOf = (minutes: number) => ({ minutes, hours: Math.round((minutes / 60) * 100) / 100 })

    /**
     * `HoursImpact` attendu : un total par type existant (les deux du jeu),
     * zéros compris, dans l'ordre des types, et la liste des types.
     */
    const impactOf = (
      minutes: MinutesByType,
      bookings: number,
      entries = 0,
      pending: { minutes: MinutesByType; entries: number } = { minutes: NONE, entries: 0 },
    ) => ({
      hourTypes: [
        expect.objectContaining({ id: fx.hourTypes.default, isDefault: true }),
        expect.objectContaining({ id: fx.hourTypes.training, isDefault: false }),
      ],
      realized: [
        { hourTypeId: fx.hourTypes.default, total: totalOf(minutes.default) },
        { hourTypeId: fx.hourTypes.training, total: totalOf(minutes.training) },
      ],
      bookings,
      entries,
      pending: [
        { hourTypeId: fx.hourTypes.default, total: totalOf(pending.minutes.default) },
        { hourTypeId: fx.hourTypes.training, total: totalOf(pending.minutes.training) },
      ],
      pendingEntries: pending.entries,
    })
    const NONE: MinutesByType = { default: 0, training: 0 }

    /** Réservations comptables non absentes d'un membre : les absences du jeu sont toutes sur `absence`. */
    const presentBookings = (user: FixtureUser) =>
      EXPECTED_ACCOUNTABLE.filter(([who, slot]) => who === user && slot !== 'absence').length

    it.each(Object.keys(EXPECTED_ALL_TIME_BY_TYPE) as FixtureUser[])(
      'pour le membre %s, compte par type ses réservations non absentes ET ses heures déclarées, depuis le début',
      async (user) => {
        const res = await getImpact({ userIds: fx.users[user] })

        expect(res.status).toBe(200)
        expect(res.body.data).toEqual(
          impactOf(
            EXPECTED_ALL_TIME_BY_TYPE[user],
            presentBookings(user),
            EXPECTED_ENTRIES[user],
            EXPECTED_ALL_TIME_PENDING[user],
          ),
        )
      },
    )

    it('additionne plusieurs membres type par type, sans somme inter-types', async () => {
      const users = Object.keys(fx.users) as FixtureUser[]
      const res = await getImpact({ userIds: users.map((user) => fx.users[user]).join(',') })

      expect(res.status).toBe(200)
      const sum = (type: keyof MinutesByType) =>
        users.reduce((total, user) => total + EXPECTED_ALL_TIME_BY_TYPE[user][type], 0)
      expect(res.body.data).toEqual(
        impactOf(
          { default: sum('default'), training: sum('training') },
          users.reduce((total, user) => total + presentBookings(user), 0),
          users.reduce((total, user) => total + EXPECTED_ENTRIES[user], 0),
          EXPECTED_ALL_TIME_PENDING.alice,
        ),
      )
      // 490 min = 8,166… h : arrondi à deux décimales par le serveur.
      expect(res.body.data.realized[1].total).toEqual({ minutes: 490, hours: 8.17 })
    })

    it('pour un événement publié, compte les réservations de ses créneaux, pas les heures déclarées rattachées', async () => {
      const res = await getImpact({ eventIds: fx.events.published })

      expect(res.status).toBe(200)
      // alice : 300 + 150 + 2040 + 60 + 120 ; bruno : 150 + 2040 (défaut) et 100 (`evening`, « training »).
      // L'heure déclarée `byAdmin` (denis, 150, rattachée) est conservée : hors impact.
      expect(res.body.data).toEqual(
        impactOf({ default: 2670 + 2190, training: 100 }, presentBookings('alice') + presentBookings('bruno')),
      )
    })

    it('pour un événement non publié, ne compte rien, même avec une heure déclarée rattachée', async () => {
      const res = await getImpact({ eventIds: fx.events.draft })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual(impactOf(NONE, 0))
    })

    it('pour des créneaux terminés, additionne les inscrits présents dans le type effectif de chaque créneau', async () => {
      // multiDay : alice et bruno (2 × 2040) ; autumn : alice et bruno (2 × 150) ; evening : bruno (100, « training »).
      const res = await getImpact({ slotIds: [fx.slots.multiDay, fx.slots.autumn, fx.slots.evening].join(',') })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual(impactOf({ default: 2 * 2040 + 2 * 150, training: 100 }, 5))
    })

    it.each<FixtureSlot>(['absence', 'cancelled', 'draft', 'ongoing', 'upcoming'])(
      'pour le créneau %s, ne compte rien',
      async (slot) => {
        const res = await getImpact({ slotIds: fx.slots[slot] })

        expect(res.status).toBe(200)
        expect(res.body.data).toEqual(impactOf(NONE, 0))
      },
    )

    it('rétablir la présence réintègre les heures dans l’impact', async () => {
      await query('UPDATE bookings SET is_absent = false WHERE id = $1', [fx.bookingId('chloe', 'absence')])

      const res = await getImpact({ slotIds: fx.slots.absence })

      expect(res.body.data).toEqual(impactOf({ default: 210, training: 0 }, 1))
    })

    it.each([
      ['membre', 'userIds'],
      ['événement', 'eventIds'],
      ['créneau', 'slotIds'],
    ])('pour un %s inconnu, répond 200 avec un total à zéro par type', async (_label, target) => {
      const res = await getImpact({ [target]: '00000000-0000-4000-8000-000000000000' })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual(impactOf(NONE, 0))
    })

    it('dans une liste, un identifiant inconnu ne compte pour rien et n’empêche pas de compter les autres', async () => {
      const res = await getImpact({ userIds: `00000000-0000-4000-8000-000000000000,${fx.users.bruno}` })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual(impactOf(EXPECTED_ALL_TIME_BY_TYPE.bruno, presentBookings('bruno')))
    })

    // Chaînes de requête brutes : la forme exacte envoyée est celle testée (paramètre répété compris).
    it.each<[string, () => string]>([
      ['sans cible', () => ''],
      ['avec deux types de cible', () => `userIds=${fx.users.alice}&eventIds=${fx.events.published}`],
      ['avec une liste vide', () => 'userIds='],
      ['avec un identifiant mal formé', () => `userIds=${fx.users.alice},pas-un-uuid`],
      ['avec une virgule finale', () => `slotIds=${fx.slots.autumn},`],
      ['avec le paramètre répété', () => `userIds=${fx.users.alice}&userIds=${fx.users.bruno}`],
      ['au-delà de 100 identifiants', () => `slotIds=${Array(101).fill(fx.slots.autumn).join(',')}`],
    ])('répond 400 VALIDATION_ERROR %s, sans atteindre PostgreSQL', async (_label, queryString) => {
      const res = await request(testServer())
        .get(`/api/admin/hours/impact?${queryString()}`)
        .set('Authorization', `Bearer ${tokenFor('bruno')}`)

      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('VALIDATION_ERROR')
    })

    it('accepte 100 identifiants', async () => {
      const res = await getImpact({ slotIds: Array(100).fill(fx.slots.evening).join(',') })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual(impactOf({ default: 0, training: 100 }, 1))
    })

    it('est réservé aux administrateurs', async () => {
      const res = await getImpact({ userIds: fx.users.alice }, 'alice')

      expect(res.status).toBe(403)
    })
  })

  describe('NFR-HP3 — plan de la requête du tableau', () => {
    /**
     * ~100 membres, ~500 créneaux passés sur deux ans, ~1 000 réservations ;
     * les statistiques sont recalculées (`ANALYZE`, permis dans une
     * transaction) pour que le planner choisisse comme il le ferait en
     * production.
     *
     * Mesuré (2026-11-22) : à ce volume le planner lit `bookings` en Seq Scan
     * + Hash Join, et encore à 43 000 réservations sur dix ans (≈ 5 ms) :
     * c'est le plan le moins coûteux pour une table de quelques pages, pas un
     * index manquant (`idx_bookings_slot_id` existe). On vérifie donc ce qui
     * garantit la tenue en charge : le temps d'exécution, et que, privé du
     * parcours séquentiel, le planner atteint `bookings` et `slots` par index
     * (bornes sargables, AD-2).
     */
    async function seedVolume(): Promise<void> {
      const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      await query(
        `INSERT INTO users (email, first_name, last_name, role)
         SELECT 'nfr-hp3-' || n || '-' || $1 || '@example.com', 'Membre' || n, 'Volume', 'user'
         FROM generate_series(1, 100) AS n`,
        [suffix],
      )
      const event = await query<{ id: string }>(
        `INSERT INTO events (name, is_published) VALUES ($1, true) RETURNING id`,
        [`NFR-HP3 ${suffix}`],
      )
      await query(
        `INSERT INTO slots (event_id, start_time, end_time, capacity)
         SELECT $1, ts, ts + INTERVAL '2 hours', 5
         FROM generate_series(TIMESTAMPTZ '2024-09-02 08:00:00Z', TIMESTAMPTZ '2026-08-20 08:00:00Z', INTERVAL '34 hours') AS ts`,
        [event.rows[0].id],
      )
      // Deux inscrits par créneau, pris en tourniquet parmi les 100 membres.
      await query(
        `WITH members AS (
           SELECT id, ROW_NUMBER() OVER (ORDER BY id) - 1 AS k FROM users WHERE email LIKE $2
         ), numbered AS (
           SELECT id, ROW_NUMBER() OVER (ORDER BY start_time) - 1 AS k FROM slots WHERE event_id = $1
         )
         INSERT INTO bookings (slot_id, user_id)
         SELECT s.id, m.id
         FROM numbered s
         CROSS JOIN generate_series(0, 1) AS seat
         JOIN members m ON m.k = (s.k * 2 + seat) % 100`,
        [event.rows[0].id, `nfr-hp3-%-${suffix}@example.com`],
      )
      // Une heure déclarée par membre tous les ~7 jours sur deux ans (~1 000 lignes), sans événement.
      await query(
        `WITH members AS (
           SELECT id, ROW_NUMBER() OVER (ORDER BY id) - 1 AS k FROM users WHERE email LIKE $1
         )
         INSERT INTO hour_entries (user_id, hour_type_id, start_time, end_time, status)
         SELECT m.id, default_hour_type_id(), ts, ts + INTERVAL '90 minutes', CASE WHEN n % 10 = 0 THEN 'pending' ELSE 'validated' END
         FROM generate_series(TIMESTAMPTZ '2024-09-03 18:00:00Z', TIMESTAMPTZ '2026-08-20 18:00:00Z', INTERVAL '17 hours') WITH ORDINALITY AS g(ts, n)
         JOIN members m ON m.k = n % 100`,
        [`nfr-hp3-%-${suffix}@example.com`],
      )
      await query('ANALYZE users')
      await query('ANALYZE events')
      await query('ANALYZE slots')
      await query('ANALYZE bookings')
      await query('ANALYZE hour_entries')
    }

    function nodes(plan: Record<string, unknown>): Array<Record<string, unknown>> {
      const children = (plan.Plans as Array<Record<string, unknown>> | undefined) ?? []
      return [plan, ...children.flatMap(nodes)]
    }

    /** Plan exécuté d'une requête paramétrée. */
    async function explain(sql: string, params: unknown[]): Promise<{ plan: Record<string, unknown>; executionMs: number }> {
      const result = await query<{ 'QUERY PLAN': Array<{ Plan: Record<string, unknown>; 'Execution Time': number }> }>(
        `EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`,
        params,
      )
      const [{ Plan: plan, 'Execution Time': executionMs }] = result.rows[0]['QUERY PLAN']
      return { plan, executionMs }
    }

    /** Plan exécuté de la requête du tableau (sur `accountable_hours`) pour l'exercice 2025-2026. */
    const explainTable = () => explain(memberHoursSql(), ['2025-09-01', '2026-08-31'])

    /**
     * Totaux par type de tout l'exercice 2025-2026 sur `accountable_hours`
     * (AD-4) : la requête partagée par l'impact et `/api/me/hours`, bornée
     * comme le tableau.
     */
    const explainHoursByType = () =>
      explain(hoursByTypeSql(startsInExerciseSql('ah.start_time', '$1::date', '$2::date')), ['2025-09-01', '2026-08-31'])

    beforeEach(async () => {
      await seedVolume()
      const count = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM bookings`)
      expect(count.rows[0].n).toBeGreaterThanOrEqual(1000)
    })

    it('tableau : répond en moins de 100 ms à ~1 000 réservations et ~1 000 heures déclarées', async () => {
      const { executionMs } = await explainTable()

      expect(executionMs).toBeLessThan(100)
    })

    it('tableau : atteint bookings, slots et hour_entries par index, sans Seq Scan', async () => {
      // Défaveur du parcours séquentiel pour cette transaction seulement : s'il
      // restait un Seq Scan sur ces tables, c'est qu'aucun index ne les sert.
      await query('SET LOCAL enable_seqscan = off')

      const { plan } = await explainTable()

      const all = nodes(plan)
      const seqScanned = all.filter((node) => node['Node Type'] === 'Seq Scan').map((node) => node['Relation Name'])
      expect(seqScanned).not.toContain('bookings')
      expect(seqScanned).not.toContain('slots')
      expect(seqScanned).not.toContain('hour_entries')
      // Les bornes de l'exercice sont sargables dans les deux branches de la
      // vue (Index Scan ou Bitmap Index Scan sur `start_time`).
      const indexes = all.map((node) => node['Index Name'])
      expect(indexes).toContain('idx_slots_start_time')
      expect(indexes).toContain('idx_hour_entries_start_time')
    })

    it('accountable_hours : totaux par type de l’exercice en moins de 100 ms, ~1 000 réservations et ~1 000 heures déclarées', async () => {
      const entries = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM hour_entries`)
      expect(entries.rows[0].n).toBeGreaterThanOrEqual(1000)

      const { executionMs } = await explainHoursByType()

      expect(executionMs).toBeLessThan(100)
    })

    it('accountable_hours : atteint bookings, slots et hour_entries par index, sans Seq Scan', async () => {
      await query('SET LOCAL enable_seqscan = off')

      const all = nodes((await explainHoursByType()).plan)

      const seqScanned = all.filter((node) => node['Node Type'] === 'Seq Scan').map((node) => node['Relation Name'])
      expect(seqScanned).not.toContain('bookings')
      expect(seqScanned).not.toContain('slots')
      expect(seqScanned).not.toContain('hour_entries')
      // Bornes sargables dans les deux branches de la vue.
      const indexes = all.map((node) => node['Index Name'])
      expect(indexes).toContain('idx_slots_start_time')
      expect(indexes).toContain('idx_hour_entries_start_time')
    })

    it('impact d’un membre sur accountable_hours : atteint ses réservations et ses heures déclarées par index', async () => {
      await query('SET LOCAL enable_seqscan = off')
      const member = await query<{ id: string }>(`SELECT id FROM users WHERE email LIKE 'nfr-hp3-1-%' LIMIT 1`)

      const { plan } = await explain(hoursByTypeSql('NOT ah.is_absent AND ah.user_id = ANY($1::uuid[])'), [
        [member.rows[0].id],
      ])

      const seqScanned = nodes(plan)
        .filter((node) => node['Node Type'] === 'Seq Scan')
        .map((node) => node['Relation Name'])
      expect(seqScanned).not.toContain('bookings')
      expect(seqScanned).not.toContain('hour_entries')
    })
  })
})
