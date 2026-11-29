import request from 'supertest'
import jwt from 'jsonwebtoken'
import type { HoursTable, MemberHoursRow } from '@timepick/shared'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import { memberHoursSql } from '../../services/hours.service'
import { DEFAULT_ORG_TIMEZONE, setOrgTimezone } from '../../utils/orgTimezone'
import {
  seedHoursFixture,
  EXPECTED_ACCOUNTABLE,
  EXPECTED_ALL_TIME_MINUTES,
  EXPECTED_BY_EXERCISE,
  type FixtureExercise,
  type FixtureSlot,
  type FixtureUser,
  type HoursFixture,
} from '../fixtures/hours-fixture'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

/**
 * Tableau des heures par membre (story 27.3) : `GET /api/admin/hours`.
 * Tout le jeu (`hours-fixture`) vit dans une transaction rollbackée par test.
 */
describe('GET /api/admin/hours — tableau des heures', () => {
  let fx: HoursFixture

  const tokenFor = (user: FixtureUser) =>
    jwt.sign({ userId: fx.users[user], role: user === 'bruno' ? 'admin' : 'user' }, JWT_SECRET, { expiresIn: '1h' })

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

  beforeEach(async () => {
    await startTestTransaction()
    fx = await seedHoursFixture()
  })

  afterEach(async () => {
    await rollbackTestTransaction()
  })

  it.each(Object.keys(EXPECTED_BY_EXERCISE) as FixtureExercise[])(
    'donne les totaux attendus du jeu partagé pour l’exercice %s',
    async (exercise) => {
      const res = await getHours(fx.exercises[exercise])

      expect(res.status).toBe(200)
      const table = res.body.data as HoursTable
      expect(table.exercise?.id).toBe(fx.exercises[exercise])

      const actual = Object.fromEntries(
        Object.entries(fixtureRows(table)).map(([user, row]) => [
          user,
          { realizedSlots: row.realizedSlots, minutes: row.realized.minutes, absences: row.absences },
        ]),
      )
      expect(actual).toEqual(EXPECTED_BY_EXERCISE[exercise])
    },
  )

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
    // alice : autumn 150 + multiDay 2040 + lastDay2330 60 ; firstDayNext (00h30 le lendemain) exclu.
    expect(fixtureRows(table).alice?.realized.minutes).toBe(150 + 2040 + 60)
  })

  it('expose prénom, nom et un HoursTotal en heures décimales à deux chiffres', async () => {
    const res = await getHours(fx.exercises.y2526)
    const rows = fixtureRows(res.body.data as HoursTable)

    expect(rows.bruno).toEqual({
      userId: fx.users.bruno,
      firstName: 'bruno',
      lastName: 'Fixture',
      realizedSlots: 3,
      // 2290 min = 38,1666… h : la vue garde les minutes, l'heure en dérive.
      realized: { minutes: 2290, hours: 38.17 },
      absences: 0,
    })
  })

  it('inclut l’administrateur inscrit et le membre à 0 h n’ayant que des absences, jamais celui sans réservation comptable', async () => {
    const res = await getHours(fx.exercises.y2526)
    const rows = fixtureRows(res.body.data as HoursTable)

    expect(rows.bruno).toBeDefined()
    expect(rows.chloe).toMatchObject({ realizedSlots: 0, realized: { minutes: 0, hours: 0 }, absences: 1 })
    expect(rows.denis).toBeUndefined()
    expect((res.body.data as HoursTable).rows.some((row) => row.userId === fx.users.denis)).toBe(false)
  })

  it('ordonne par nom puis prénom, noms absents en dernier', async () => {
    // Le nom prime sur le prénom (bruno avant alice), un nom absent passe après tous les autres.
    await query(`UPDATE users SET last_name = 'Zola' WHERE id = $1`, [fx.users.alice])
    await query(`UPDATE users SET last_name = 'Abel' WHERE id = $1`, [fx.users.bruno])
    await query(`UPDATE users SET last_name = NULL WHERE id = $1`, [fx.users.chloe])

    const res = await getHours(fx.exercises.y2526)

    const fixtureIds = new Set(Object.values(fx.users))
    const order = (res.body.data as HoursTable).rows.filter((row) => fixtureIds.has(row.userId)).map((row) => row.userId)
    expect(order).toEqual([fx.users.bruno, fx.users.alice, fx.users.chloe])
  })

  it('sans exercice de référence, répond exercise: null et aucune ligne', async () => {
    await query('UPDATE exercises SET is_reference = false')

    const res = await getHours()

    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ exercise: null, rows: [] })
  })

  it('sans aucun exercice, répond exercise: null et aucune ligne', async () => {
    await query('DELETE FROM exercises')

    const res = await getHours()

    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ exercise: null, rows: [] })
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

    const SUMMARY_HEADER = [
      'Exercice',
      'Prénom',
      'Nom',
      'Créneaux réalisés',
      'Heures réalisées (minutes)',
      'Heures réalisées (heures)',
      'Absences',
    ]
    const DETAIL_HEADER = [
      'Exercice',
      'Prénom',
      'Nom',
      'Événement',
      'Début',
      'Fin',
      'Durée (minutes)',
      'Durée (heures)',
      'Présence',
    ]

    it.each(Object.keys(EXPECTED_BY_EXERCISE) as FixtureExercise[])(
      'NFR-HP1 — exercice %s : minutes « Présent » du détail = synthèse = tableau = Mon agenda, pour chaque membre',
      async (exercise) => {
        const exerciseId = fx.exercises[exercise]
        const tableBody = (await getHours(exerciseId)).body.data as HoursTable
        const table = fixtureRows(tableBody)
        const summary = fixtureRecords((await getExport({ exerciseId, format: 'summary' })).text)
        const detail = fixtureRecords((await getExport({ exerciseId, format: 'detail' })).text)

        const members = Object.keys(EXPECTED_BY_EXERCISE[exercise]) as FixtureUser[]
        expect(summary.map((r) => r['Prénom']).sort()).toEqual([...members].sort())
        expect(new Set(detail.map((r) => r['Prénom']))).toEqual(new Set(members))
        expect([...summary, ...detail].every((r) => r['Exercice'] === tableBody.exercise?.name)).toBe(true)

        for (const user of members) {
          const tableRow = table[user]
          const [summaryRow] = summary.filter((r) => r['Prénom'] === user)
          const lines = detail.filter((r) => r['Prénom'] === user)
          const present = lines.filter((r) => r['Présence'] === 'Présent')
          const presentMinutes = present.reduce((sum, r) => sum + Number(r['Durée (minutes)']), 0)

          expect(tableRow?.realized.minutes).toBe(EXPECTED_BY_EXERCISE[exercise][user]?.minutes)
          expect(Number(summaryRow['Heures réalisées (minutes)'])).toBe(tableRow?.realized.minutes)
          expect(presentMinutes).toBe(tableRow?.realized.minutes)
          expect(Number(summaryRow['Créneaux réalisés'])).toBe(present.length)
          expect(Number(summaryRow['Absences'])).toBe(lines.filter((r) => r['Présence'] === 'Absent').length)
          expect(Number(summaryRow['Absences'])).toBe(tableRow?.absences)
        }

        // Mon agenda, vu par chaque membre du jeu sur le même exercice : même
        // `HoursTotal` que sa ligne du tableau et que sa synthèse exportée ;
        // 0 pour celui qui n'y figure pas (aucune réservation comptable).
        for (const user of Object.keys(fx.users) as FixtureUser[]) {
          const meRes = await request(testServer())
            .get('/api/me/slots')
            .query({ exerciseId })
            .set('Authorization', `Bearer ${tokenFor(user)}`)
          expect(meRes.status).toBe(200)
          const [summaryRow] = summary.filter((r) => r['Prénom'] === user)

          expect({ user, total: meRes.body.data.totalRealized }).toEqual({
            user,
            total: table[user]?.realized ?? { minutes: 0, hours: 0 },
          })
          expect(meRes.body.data.totalRealized.minutes).toBe(Number(summaryRow?.['Heures réalisées (minutes)'] ?? 0))
          expect(meRes.body.data.totalRealized.hours).toBe(
            Number((summaryRow?.['Heures réalisées (heures)'] ?? '0').replace(',', '.')),
          )
        }
      },
    )

    it('synthèse : en-tête, nom de l’exercice, heures décimales à virgule, fichier nommé et daté', async () => {
      const res = await getExport({ exerciseId: fx.exercises.y2526, format: 'summary' })

      expect(res.status).toBe(200)
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8')
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="heures_synthese_2025_2026_\d{4}-\d{2}-\d{2}\.csv"$/,
      )
      expect(parseCsv(res.text)[0]).toEqual(SUMMARY_HEADER)

      const byUser = Object.fromEntries(fixtureRecords(res.text).map((r) => [r['Prénom'], r]))
      expect(byUser.bruno).toEqual({
        Exercice: '2025-2026',
        Prénom: 'bruno',
        Nom: 'Fixture',
        'Créneaux réalisés': '3',
        'Heures réalisées (minutes)': '2290',
        'Heures réalisées (heures)': '38,17',
        Absences: '0',
      })
      expect(byUser.chloe).toMatchObject({
        'Heures réalisées (minutes)': '0',
        'Heures réalisées (heures)': '0,00',
        Absences: '1',
      })
    })

    it('détail : une ligne par réservation comptable, dates en heure de Paris, y compris le créneau de 23h30 du dernier jour', async () => {
      const res = await getExport({ exerciseId: fx.exercises.y2526, format: 'detail' })

      expect(res.status).toBe(200)
      expect(res.headers['content-disposition']).toMatch(/filename="heures_detail_2025_2026_\d{4}-\d{2}-\d{2}\.csv"/)
      expect(parseCsv(res.text)[0]).toEqual(DETAIL_HEADER)

      const alice = fixtureRecords(res.text).filter((r) => r['Prénom'] === 'alice')
      expect(alice.every((r) => r['Événement'].startsWith('Heures fixture publié '))).toBe(true)
      // Ordre par début ; heure d'été (UTC+2) en octobre et août, d'hiver (UTC+1) en janvier et mars.
      expect(alice.map((r) => [r['Début'], r['Fin'], r['Durée (minutes)'], r['Durée (heures)'], r['Présence']])).toEqual([
        ['04/10/2025 10:00', '04/10/2025 12:30', '150', '2,50', 'Présent'],
        ['10/01/2026 10:00', '10/01/2026 13:30', '210', '3,50', 'Absent'],
        ['14/03/2026 08:00', '15/03/2026 18:00', '2040', '34,00', 'Présent'],
        ['31/08/2026 23:30', '01/09/2026 00:30', '60', '1,00', 'Présent'],
      ])
      const brunoEvening = fixtureRecords(res.text).find(
        (r) => r['Prénom'] === 'bruno' && r['Début'] === '20/05/2026 18:00',
      )
      expect(brunoEvening).toMatchObject({ Fin: '20/05/2026 19:40', 'Durée (minutes)': '100', 'Durée (heures)': '1,67' })
    })

    it('fuseau réglé America/Toronto : bornes d’exercice et dates du détail suivent le fuseau', async () => {
      // Story 28.1. Toronto est en heure d'été du 08/03 au 01/11/2026. Le
      // créneau `firstDayNext` (01/09/2026 00:30 Paris) commence le 31/08 à
      // 18h30 à Toronto : il rejoint y2526 et quitte y2627.
      setOrgTimezone('America/Toronto')
      try {
        const res = await getExport({ exerciseId: fx.exercises.y2526, format: 'detail' })
        expect(res.status).toBe(200)
        const alice = fixtureRecords(res.text).filter((r) => r['Prénom'] === 'alice')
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
        expect(fixtureRows(table).alice).toMatchObject({ realizedSlots: 4, realized: { minutes: 150 + 2040 + 60 + 120 } })
        const next = (await getHours(fx.exercises.y2627)).body.data as HoursTable
        expect(fixtureRows(next).alice).toBeUndefined()

        // Mon agenda : même total que le tableau admin dans le même fuseau.
        const meTotal = async (exerciseId: string) =>
          (
            await request(testServer())
              .get('/api/me/slots')
              .query({ exerciseId })
              .set('Authorization', `Bearer ${tokenFor('alice')}`)
          ).body.data.totalRealized.minutes
        expect(await meTotal(fx.exercises.y2526)).toBe(150 + 2040 + 60 + 120)
        expect(await meTotal(fx.exercises.y2627)).toBe(0)
      } finally {
        setOrgTimezone(DEFAULT_ORG_TIMEZONE)
      }
    })

    it("le créneau à cheval sur deux exercices n'apparaît que dans celui où il commence", async () => {
      const y2425 = fixtureRecords((await getExport({ exerciseId: fx.exercises.y2425, format: 'detail' })).text)
      const y2627 = fixtureRecords((await getExport({ exerciseId: fx.exercises.y2627, format: 'detail' })).text)

      expect(y2425.map((r) => [r['Début'], r['Fin']])).toEqual([['31/08/2025 22:00', '01/09/2025 03:00']])
      expect(y2627.map((r) => [r['Début'], r['Fin']])).toEqual([['01/09/2026 00:30', '01/09/2026 02:30']])
    })

    it.each(['summary', 'detail'])("l'export %s ne contient ni adresse e-mail ni auteur de marquage (AD-8)", async (format) => {
      const res = await getExport({ exerciseId: fx.exercises.y2526, format })

      const [header] = parseCsv(res.text)
      expect(header.some((name) => /mail|auteur|marqu/i.test(name))).toBe(false)
      // Les adresses du jeu sont `hours-fixture-<membre>-…@example.com`.
      expect(res.text).not.toMatch(/@|hours-fixture-/)
      // L'absence de chloé, marquée par bruno, ne porte que « Absent ».
      const chloe = fixtureRecords(res.text).filter((r) => r['Prénom'] === 'chloe')
      expect(chloe).toHaveLength(1)
      expect(Object.values(chloe[0])).not.toContain('bruno')
    })

    it('échappe un nom ou un événement contenant « ; » ou des guillemets', async () => {
      await query(`UPDATE users SET last_name = $2 WHERE id = $1`, [fx.users.alice, 'Dupont; "la Grande"'])
      await query(`UPDATE events SET name = $2 WHERE id = $1`, [fx.events.published, 'Fête "d\'été"; buvette'])

      const summary = await getExport({ exerciseId: fx.exercises.y2526, format: 'summary' })
      const detail = await getExport({ exerciseId: fx.exercises.y2526, format: 'detail' })

      expect(summary.text).toContain(';"Dupont; ""la Grande""";')
      expect(detail.text).toContain(';"Fête ""d\'été""; buvette";')
      const aliceSummary = records(summary.text).filter((r) => r['Nom'] === 'Dupont; "la Grande"')
      expect(aliceSummary).toHaveLength(1)
      expect(aliceSummary[0]['Heures réalisées (minutes)']).toBe(String(150 + 2040 + 60))
      const aliceDetail = records(detail.text).filter((r) => r['Nom'] === 'Dupont; "la Grande"')
      expect(aliceDetail).toHaveLength(4)
      expect(aliceDetail.every((r) => r['Événement'] === 'Fête "d\'été"; buvette')).toBe(true)
    })

    it('suit l’ordre du tableau : nom, prénom, noms absents en dernier, puis début de créneau', async () => {
      await query(`UPDATE users SET last_name = 'Zola' WHERE id = $1`, [fx.users.alice])
      await query(`UPDATE users SET last_name = 'Abel' WHERE id = $1`, [fx.users.bruno])
      await query(`UPDATE users SET last_name = NULL WHERE id = $1`, [fx.users.chloe])
      const byFirstName = (text: string) =>
        records(text).filter((r) => Object.keys(fx.users).includes(r['Prénom']))

      const summary = byFirstName((await getExport({ exerciseId: fx.exercises.y2526, format: 'summary' })).text)
      const detail = byFirstName((await getExport({ exerciseId: fx.exercises.y2526, format: 'detail' })).text)

      expect(summary.map((r) => r['Prénom'])).toEqual(['bruno', 'alice', 'chloe'])
      expect(detail.map((r) => [r['Prénom'], r['Début']])).toEqual([
        ['bruno', '04/10/2025 10:00'],
        ['bruno', '14/03/2026 08:00'],
        ['bruno', '20/05/2026 18:00'],
        ['alice', '04/10/2025 10:00'],
        ['alice', '10/01/2026 10:00'],
        ['alice', '14/03/2026 08:00'],
        ['alice', '31/08/2026 23:30'],
        ['chloe', '10/01/2026 10:00'],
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

      const summary = records((await getExport({ exerciseId: fx.exercises.y2526, format: 'summary' })).text)
      const detail = records((await getExport({ exerciseId: fx.exercises.y2526, format: 'detail' })).text)

      const alice = summary.find((r) => r['Nom'] === "'+33")
      expect(alice?.['Prénom']).toBe(`'=HYPERLINK("http://example.com";"clic")`)
      expect(summary.some((r) => r['Nom'] === "'-Martin")).toBe(true)
      const fixtureDetail = detail.filter((r) => ["'+33", "'-Martin", 'Fixture'].includes(r['Nom']))
      expect(fixtureDetail.length).toBeGreaterThan(0)
      expect(fixtureDetail.every((r) => r['Événement'] === "'@SUM(1)")).toBe(true)
      // Aucune cellule texte ne commence par un déclencheur de formule.
      for (const r of [...summary, ...detail]) {
        for (const name of ['Exercice', 'Prénom', 'Nom', 'Événement']) {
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

    /** `HoursImpact` attendu pour un total de minutes : `hours` suit la règle `ROUND(minutes / 60.0, 2)`. */
    const impactOf = (minutes: number, bookings: number) => ({
      realized: { minutes, hours: Math.round((minutes / 60) * 100) / 100 },
      bookings,
    })

    /** Réservations comptables non absentes d'un membre : les absences du jeu sont toutes sur `absence`. */
    const presentBookings = (user: FixtureUser) =>
      EXPECTED_ACCOUNTABLE.filter(([who, slot]) => who === user && slot !== 'absence').length

    it.each(Object.keys(EXPECTED_ALL_TIME_MINUTES) as FixtureUser[])(
      'pour le membre %s, égale ses minutes depuis le début (absences, annulé, brouillon, en cours et à venir exclus)',
      async (user) => {
        const res = await getImpact({ userIds: fx.users[user] })

        expect(res.status).toBe(200)
        expect(res.body.data).toEqual(impactOf(EXPECTED_ALL_TIME_MINUTES[user], presentBookings(user)))
      },
    )

    it('additionne plusieurs membres, sans borne d’exercice', async () => {
      const users = Object.keys(fx.users) as FixtureUser[]
      const res = await getImpact({ userIds: users.map((user) => fx.users[user]).join(',') })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual(
        impactOf(
          users.reduce((sum, user) => sum + EXPECTED_ALL_TIME_MINUTES[user], 0),
          users.reduce((sum, user) => sum + presentBookings(user), 0),
        ),
      )
      // 4960 min = 82,666… h : arrondi à deux décimales par le serveur.
      expect(res.body.data.realized).toEqual({ minutes: 4960, hours: 82.67 })
    })

    it('pour un événement publié, compte toutes les réservations comptables non absentes de ses créneaux', async () => {
      const res = await getImpact({ eventIds: fx.events.published })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual(
        impactOf(EXPECTED_ALL_TIME_MINUTES.alice + EXPECTED_ALL_TIME_MINUTES.bruno, presentBookings('alice') + presentBookings('bruno')),
      )
    })

    it('pour un événement brouillon, ne compte rien', async () => {
      const res = await getImpact({ eventIds: fx.events.draft })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual(impactOf(0, 0))
    })

    it('pour des créneaux terminés, additionne les inscrits présents', async () => {
      // multiDay : alice et bruno (2 × 2040) ; autumn : alice et bruno (2 × 150) ; evening : bruno (100).
      const res = await getImpact({ slotIds: [fx.slots.multiDay, fx.slots.autumn, fx.slots.evening].join(',') })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual(impactOf(2 * 2040 + 2 * 150 + 100, 5))
    })

    it.each<FixtureSlot>(['absence', 'cancelled', 'draft', 'ongoing', 'upcoming'])(
      'pour le créneau %s, ne compte rien',
      async (slot) => {
        const res = await getImpact({ slotIds: fx.slots[slot] })

        expect(res.status).toBe(200)
        expect(res.body.data).toEqual(impactOf(0, 0))
      },
    )

    it('rétablir la présence réintègre les heures dans l’impact', async () => {
      await query('UPDATE bookings SET is_absent = false WHERE id = $1', [fx.bookingId('chloe', 'absence')])

      const res = await getImpact({ slotIds: fx.slots.absence })

      expect(res.body.data).toEqual(impactOf(210, 1))
    })

    it.each([
      ['membre', 'userIds'],
      ['événement', 'eventIds'],
      ['créneau', 'slotIds'],
    ])('pour un %s inconnu, répond 200 sans heures', async (_label, target) => {
      const res = await getImpact({ [target]: '00000000-0000-4000-8000-000000000000' })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual(impactOf(0, 0))
    })

    it('dans une liste, un identifiant inconnu ne compte pour rien et n’empêche pas de compter les autres', async () => {
      const res = await getImpact({ userIds: `00000000-0000-4000-8000-000000000000,${fx.users.bruno}` })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual(impactOf(EXPECTED_ALL_TIME_MINUTES.bruno, presentBookings('bruno')))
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
      expect(res.body.data).toEqual(impactOf(100, 1))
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
      await query('ANALYZE users')
      await query('ANALYZE events')
      await query('ANALYZE slots')
      await query('ANALYZE bookings')
    }

    function nodes(plan: Record<string, unknown>): Array<Record<string, unknown>> {
      const children = (plan.Plans as Array<Record<string, unknown>> | undefined) ?? []
      return [plan, ...children.flatMap(nodes)]
    }

    /** Plan exécuté de la requête du tableau pour l'exercice 2025-2026. */
    async function explainTable(): Promise<{ plan: Record<string, unknown>; executionMs: number }> {
      const explain = await query<{ 'QUERY PLAN': Array<{ Plan: Record<string, unknown>; 'Execution Time': number }> }>(
        `EXPLAIN (ANALYZE, FORMAT JSON) ${memberHoursSql()}`,
        ['2025-09-01', '2026-08-31'],
      )
      const [{ Plan: plan, 'Execution Time': executionMs }] = explain.rows[0]['QUERY PLAN']
      return { plan, executionMs }
    }

    beforeEach(async () => {
      await seedVolume()
      const count = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM bookings`)
      expect(count.rows[0].n).toBeGreaterThanOrEqual(1000)
    })

    it('répond en moins de 100 ms à ~1 000 réservations', async () => {
      const { executionMs } = await explainTable()

      expect(executionMs).toBeLessThan(100)
    })

    it('peut atteindre bookings et slots par index, sans Seq Scan', async () => {
      // Défaveur du parcours séquentiel pour cette transaction seulement : s'il
      // restait un Seq Scan sur ces tables, c'est qu'aucun index ne les sert.
      await query('SET LOCAL enable_seqscan = off')

      const { plan } = await explainTable()

      const all = nodes(plan)
      const seqScanned = all.filter((node) => node['Node Type'] === 'Seq Scan').map((node) => node['Relation Name'])
      expect(seqScanned).not.toContain('bookings')
      expect(seqScanned).not.toContain('slots')
      // Les bornes de l'exercice sont sargables : `slots` est filtrée par son
      // index sur `start_time` (Index Scan ou Bitmap Index Scan).
      expect(all.map((node) => node['Index Name'])).toContain('idx_slots_start_time')
    })
  })
})
