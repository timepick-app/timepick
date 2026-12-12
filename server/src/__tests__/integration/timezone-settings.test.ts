import { describe, it, expect, jest, beforeEach, afterEach, afterAll } from '@jest/globals'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { sessionClaims } from '../helpers/auth'
import { ERROR_CODES, LEGACY_TIMEZONE_IDS, currentTimezoneId } from '@timepick/shared'
import { testServer } from '../helpers/test-server'
import { query } from '../../db'
import { startTestTransaction, rollbackTestTransaction } from '../helpers/transaction'
import * as emailService from '../../services/email-send.service'
import * as emailTransport from '../../services/email-transport.service'
import { loadOrganizationTimezone } from '../../services/timezone-settings.service'
import { DEFAULT_ORG_TIMEZONE, getOrgTimezone, setOrgTimezone } from '../../utils/orgTimezone'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

/**
 * Fuseau de l'organisation (story 28.1, AD-1/AD-2/AD-3) : liste admise,
 * écriture admin et setup, cache rafraîchi après l'écriture, chargement au
 * démarrage, exposition publique, e-mail de réservation formaté dans le
 * fuseau écrit. Le process de test tourne en America/New_York (`jest.config.js`).
 */

const EMAIL_PREFIX = 'test-tz-settings-'

async function insertUser(role: 'admin' | 'user'): Promise<{ id: string; token: string }> {
  const suffix = `${Date.now()}-${Math.random().toString(36).substring(7)}`
  const result = await query<{ id: string }>(
    `INSERT INTO users (email, first_name, role) VALUES ($1, $2, $3) RETURNING id`,
    [`${EMAIL_PREFIX}${role}-${suffix}@example.com`, 'Fuseau', role],
  )
  const id = result.rows[0].id
  return { id, token: jwt.sign({ ...sessionClaims(), userId: id, role }, JWT_SECRET, { expiresIn: '1h' }) }
}

async function storedTimezone(): Promise<string | undefined> {
  const result = await query<{ value: string }>(`SELECT value FROM app_config WHERE key = 'organization_timezone'`)
  return result.rows[0]?.value
}

/** Valeurs hors liste : casse, inconnu, injection, alias IANA, ancien nom ICU, vide. */
const REFUSED = ['europe/paris', 'Mars/Olympus', "Europe/Paris'; --", 'America/Montreal', 'Asia/Calcutta', '']

afterEach(async () => {
  jest.restoreAllMocks()
  setOrgTimezone(DEFAULT_ORG_TIMEZONE)
  await query(`DELETE FROM app_config WHERE key = 'organization_timezone'`)
})

afterAll(async () => {
  await query(`DELETE FROM users WHERE email LIKE '${EMAIL_PREFIX}%'`)
})

describe('Fuseau — routes admin', () => {
  let admin: { id: string; token: string }

  beforeEach(async () => {
    admin = await insertUser('admin')
  })

  describe('GET /api/admin/settings/timezones', () => {
    it('renvoie la liste admise : canonique Intl sous son nom IANA actuel ∪ UTC, connue de PostgreSQL, triée, avec décalage courant', async () => {
      const res = await request(testServer())
        .get('/api/admin/settings/timezones')
        .set('Authorization', `Bearer ${admin.token}`)

      expect(res.status).toBe(200)
      const entries = res.body.data as Array<{ id: string; utcOffset: string }>
      const ids = entries.map((entry) => entry.id)

      expect(ids).toEqual(
        expect.arrayContaining(['Europe/Paris', 'America/Toronto', 'UTC', 'Australia/Sydney', 'Asia/Kolkata', 'Europe/Kyiv']),
      )
      // Alias IANA (lien vers America/Toronto), ancien nom ICU et nom propre à PostgreSQL : absents.
      expect(ids).not.toContain('America/Montreal')
      expect(ids).not.toContain('Asia/Calcutta')
      expect(ids).not.toContain('Factory')
      expect(ids).not.toContain('US/Pacific')

      // Aucun fuseau d'Intl perdu par l'intersection, y compris avec un PostgreSQL
      // sans les liens hérités du tzdata (image Debian `postgres:16` de la CI) :
      // un ancien nom absent de LEGACY_TIMEZONE_IDS ferait échouer ce décompte.
      const intl = new Set([...Intl.supportedValuesOf('timeZone').map(currentTimezoneId), 'UTC'])
      expect(ids.filter((id) => !intl.has(id))).toEqual([])
      expect(ids).toHaveLength(intl.size)
      const pg = await query<{ name: string }>(`SELECT name FROM pg_timezone_names WHERE name = ANY($1::text[])`, [ids])
      expect(pg.rowCount).toBe(ids.length)

      expect(ids).toEqual([...ids].sort())
      expect(new Set(ids).size).toBe(ids.length)
      for (const entry of entries) expect(entry.utcOffset).toMatch(/^[+-]\d{2}:\d{2}$/)
      expect(entries.find((entry) => entry.id === 'UTC')?.utcOffset).toBe('+00:00')
      // Quart d'heure, sans heure d'été : décalage stable toute l'année.
      expect(entries.find((entry) => entry.id === 'Australia/Eucla')?.utcOffset).toBe('+08:45')
    })

    it('est réservée aux administrateurs', async () => {
      const member = await insertUser('user')
      const anonymous = await request(testServer()).get('/api/admin/settings/timezones')
      const asMember = await request(testServer())
        .get('/api/admin/settings/timezones')
        .set('Authorization', `Bearer ${member.token}`)

      expect(anonymous.status).toBe(401)
      expect(asMember.status).toBe(403)
    })
  })

  describe('PUT /api/admin/settings/timezone', () => {
    it('écrit la clé, remplace le cache et expose le fuseau sur la route publique', async () => {
      const res = await request(testServer())
        .put('/api/admin/settings/timezone')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ timezone: 'America/Toronto' })

      expect(res.status).toBe(200)
      expect(res.body.data).toEqual({ timezone: 'America/Toronto' })
      expect(await storedTimezone()).toBe('America/Toronto')
      expect(getOrgTimezone()).toBe('America/Toronto')

      const pub = await request(testServer()).get('/api/public/organization')
      expect(pub.body.data.timezone).toBe('America/Toronto')

      // Réécriture : mise à jour de la ligne existante.
      const again = await request(testServer())
        .put('/api/admin/settings/timezone')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ timezone: 'UTC' })
      expect(again.status).toBe(200)
      expect(await storedTimezone()).toBe('UTC')
      expect(getOrgTimezone()).toBe('UTC')
    })

    it.each(REFUSED)('refuse %j en 400 TIMEZONE_NOT_ALLOWED, sans toucher base ni cache', async (timezone) => {
      const res = await request(testServer())
        .put('/api/admin/settings/timezone')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ timezone })

      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe(ERROR_CODES.TIMEZONE_NOT_ALLOWED)
      expect(res.body.error.message).toBe(
        "Ce fuseau horaire n'est pas proposé par TimePick : le fuseau actuel est conservé. Choisissez-en un dans la liste.",
      )
      expect(await storedTimezone()).toBeUndefined()
      expect(getOrgTimezone()).toBe('Europe/Paris')
    })

    it('refuse un corps sans fuseau ou non textuel avec le même code', async () => {
      for (const body of [{}, { timezone: 42 }, { timezone: ['Europe/Paris'] }]) {
        const res = await request(testServer())
          .put('/api/admin/settings/timezone')
          .set('Authorization', `Bearer ${admin.token}`)
          .send(body)
        expect(res.status).toBe(400)
        expect(res.body.error.code).toBe(ERROR_CODES.TIMEZONE_NOT_ALLOWED)
      }
      expect(getOrgTimezone()).toBe('Europe/Paris')
    })

    it("laisse le cache intact quand l'écriture en base échoue", async () => {
      await startTestTransaction()
      try {
        await query(`ALTER TABLE app_config ADD CONSTRAINT tz_write_blocked CHECK (key <> 'organization_timezone')`)
        const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})

        const res = await request(testServer())
          .put('/api/admin/settings/timezone')
          .set('Authorization', `Bearer ${admin.token}`)
          .send({ timezone: 'America/Toronto' })

        expect(res.status).toBe(500)
        expect(res.body.error.code).toBe(ERROR_CODES.INTERNAL_ERROR)
        expect(consoleError).toHaveBeenCalled()
        expect(getOrgTimezone()).toBe('Europe/Paris')
      } finally {
        await rollbackTestTransaction()
      }
    })

    it('est réservée aux administrateurs', async () => {
      const member = await insertUser('user')
      const res = await request(testServer())
        .put('/api/admin/settings/timezone')
        .set('Authorization', `Bearer ${member.token}`)
        .send({ timezone: 'America/Toronto' })

      expect(res.status).toBe(403)
      expect(getOrgTimezone()).toBe('Europe/Paris')
    })
  })

  describe('GET /api/admin/settings/timezone/usage', () => {
    async function usage(): Promise<{ slots: number; exercises: number }> {
      const res = await request(testServer())
        .get('/api/admin/settings/timezone/usage')
        .set('Authorization', `Bearer ${admin.token}`)
      expect(res.status).toBe(200)
      return res.body.data
    }

    it('compte tous les créneaux et exercices de l’instance', async () => {
      await startTestTransaction()
      try {
        const before = await usage()
        const event = await query<{ id: string }>(
          `INSERT INTO events (name, is_published) VALUES ('Fuseau usage', false) RETURNING id`,
        )
        await query(
          `INSERT INTO slots (event_id, start_time, end_time, capacity) VALUES
             ($1, '2027-01-15T15:00:00Z', '2027-01-15T17:00:00Z', 2),
             ($1, '2020-01-15T15:00:00Z', '2020-01-15T17:00:00Z', 2)`,
          [event.rows[0].id],
        )
        await query(`INSERT INTO exercises (name, starts_on, ends_on) VALUES ('Fuseau usage', '2027-01-01', '2027-12-31')`)

        // Créneau passé et événement non publié compris : leurs heures affichées changent aussi.
        expect(await usage()).toEqual({ slots: before.slots + 2, exercises: before.exercises + 1 })
      } finally {
        await rollbackTestTransaction()
      }
    })

    it('est réservée aux administrateurs', async () => {
      const member = await insertUser('user')
      const anonymous = await request(testServer()).get('/api/admin/settings/timezone/usage')
      const asMember = await request(testServer())
        .get('/api/admin/settings/timezone/usage')
        .set('Authorization', `Bearer ${member.token}`)

      expect(anonymous.status).toBe(401)
      expect(asMember.status).toBe(403)
    })
  })

  it('un e-mail de réservation envoyé après le changement est formaté dans le nouveau fuseau, sans mention « heures de … »', async () => {
    // Envoi en tâche de fond : la promesse se résout à l'appel du service e-mail,
    // puis au message réellement remis au transport (corps rendu).
    let emailSent!: (data: { slotDate: string; slotTime: string }) => void
    const sent = new Promise<{ slotDate: string; slotTime: string }>((resolve) => {
      emailSent = resolve
    })
    // `mail` est aussi rejetée si l'envoi échoue avant le transport : le test
    // échoue avec un message au lieu d'attendre le délai de Jest.
    let mailSent!: (mail: { text?: unknown; html?: unknown }) => void
    let mailFailed!: (error: Error) => void
    const mail = new Promise<{ text?: unknown; html?: unknown }>((resolve, reject) => {
      mailSent = resolve
      mailFailed = reject
    })
    const sendReservationEmail = emailService.sendReservationEmail
    jest.spyOn(emailService, 'sendReservationEmail').mockImplementation(async (data) => {
      emailSent(data)
      const ok = await sendReservationEmail(data)
      if (!ok) mailFailed(new Error("l'e-mail de réservation n'a pas atteint le transport"))
      return ok
    })
    jest.spyOn(emailTransport, 'getTransporter').mockResolvedValue({} as Awaited<ReturnType<typeof emailTransport.getTransporter>>)
    jest.spyOn(emailTransport, 'sendMailWithFallback').mockImplementation(async (_transporter, options) => {
      mailSent(options)
      return true
    })
    const member = await insertUser('user')
    const event = await query<{ id: string }>(
      `INSERT INTO events (name, is_published) VALUES ('Fuseau e-mail', true) RETURNING id`,
    )
    const eventId = event.rows[0].id
    try {
      await query(`INSERT INTO event_users (event_id, user_id) VALUES ($1, $2)`, [eventId, member.id])
      // 15/01/2027 15:00Z → 17:00Z : 10:00 → 12:00 à Toronto (UTC−5), 16:00 → 18:00 à Paris.
      const slot = await query<{ id: string }>(
        `INSERT INTO slots (event_id, start_time, end_time, capacity)
         VALUES ($1, '2027-01-15T15:00:00Z', '2027-01-15T17:00:00Z', 2) RETURNING id`,
        [eventId],
      )

      const put = await request(testServer())
        .put('/api/admin/settings/timezone')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ timezone: 'America/Toronto' })
      expect(put.status).toBe(200)

      const booking = await request(testServer())
        .post('/api/public/reservations')
        .set('Authorization', `Bearer ${member.token}`)
        .send({ slotId: slot.rows[0].id })
      expect(booking.status).toBe(201)

      expect(await sent).toMatchObject({ slotDate: '15/01/2027', slotTime: '10:00 → 12:00' })
      // Corps remis au transport : l'heure de l'organisation, jamais la mention
      // d'interface FR86 (« Heures de Toronto »), réservée aux écrans.
      const { text, html } = await mail
      expect(text).toContain('10:00 → 12:00')
      expect(`${text}\n${html}`).not.toContain('Heures de Toronto')
    } finally {
      await query(`DELETE FROM bookings WHERE slot_id IN (SELECT id FROM slots WHERE event_id = $1)`, [eventId])
      await query(`DELETE FROM slots WHERE event_id = $1`, [eventId])
      await query(`DELETE FROM event_users WHERE event_id = $1`, [eventId])
      await query(`DELETE FROM events WHERE id = $1`, [eventId])
    }
  })
})

describe('Fuseau — miroirs setup', () => {
  beforeEach(async () => {
    // Pas d'admin → checkSetupNotDone laisse passer (comme setup-organization.test.ts).
    await query("DELETE FROM users WHERE role = 'admin'")
  })

  it('GET /api/setup/timezones renvoie la même liste que la route admin', async () => {
    const res = await request(testServer()).get('/api/setup/timezones')

    expect(res.status).toBe(200)
    const ids = (res.body.data as Array<{ id: string }>).map((entry) => entry.id)
    expect(ids).toEqual(expect.arrayContaining(['Europe/Paris', 'America/Toronto', 'UTC']))
    expect(ids).not.toContain('America/Montreal')
  })

  it('PUT /api/setup/timezone écrit la clé et le cache ; refuse une valeur hors liste', async () => {
    const refused = await request(testServer()).put('/api/setup/timezone').send({ timezone: 'europe/paris' })
    expect(refused.status).toBe(400)
    expect(refused.body.error.code).toBe(ERROR_CODES.TIMEZONE_NOT_ALLOWED)
    expect(getOrgTimezone()).toBe('Europe/Paris')

    const res = await request(testServer()).put('/api/setup/timezone').send({ timezone: 'Australia/Sydney' })
    expect(res.status).toBe(200)
    expect(await storedTimezone()).toBe('Australia/Sydney')
    expect(getOrgTimezone()).toBe('Australia/Sydney')
  })

  it("n'expose pas le décompte des créneaux et exercices (aucune confirmation dans l'assistant)", async () => {
    const res = await request(testServer()).get('/api/setup/timezone/usage')
    expect(res.status).toBe(404)
  })

  it('disparaissent (404) une fois le setup terminé', async () => {
    await insertUser('admin')

    const list = await request(testServer()).get('/api/setup/timezones')
    const put = await request(testServer()).put('/api/setup/timezone').send({ timezone: 'UTC' })

    expect(list.status).toBe(404)
    expect(put.status).toBe(404)
    expect(getOrgTimezone()).toBe('Europe/Paris')
  })
})

describe('Fuseau — chargement au démarrage (loadOrganizationTimezone)', () => {
  it('clé absente : Europe/Paris', async () => {
    setOrgTimezone('UTC')
    await loadOrganizationTimezone()
    expect(getOrgTimezone()).toBe('Europe/Paris')
  })

  it('clé présente : la valeur stockée', async () => {
    await query(`INSERT INTO app_config (key, value) VALUES ('organization_timezone', 'America/Toronto')`)
    await loadOrganizationTimezone()
    expect(getOrgTimezone()).toBe('America/Toronto')
  })

  it('ancien nom ICU stocké : chargé sous son nom IANA actuel, base inchangée', async () => {
    await query(`INSERT INTO app_config (key, value) VALUES ('organization_timezone', 'Asia/Calcutta')`)
    await loadOrganizationTimezone()
    expect(getOrgTimezone()).toBe('Asia/Kolkata')
    expect(await storedTimezone()).toBe('Asia/Calcutta')
  })

  it('valeur stockée hors liste : refuse de démarrer, cache intact', async () => {
    await query(`INSERT INTO app_config (key, value) VALUES ('organization_timezone', 'europe/paris')`)
    await expect(loadOrganizationTimezone()).rejects.toThrow(/organization_timezone = "europe\/paris"/)
    expect(getOrgTimezone()).toBe('Europe/Paris')
  })
})

describe('Fuseau — anciens noms ICU (LEGACY_TIMEZONE_IDS)', () => {
  // Seule l'équivalence fait foi : que l'ICU de Node adopte un jour le nom actuel
  // comme canonique ne casse rien (la liste admise dédoublonne). Le décompte « aucun
  // fuseau perdu » de la liste admise signale, lui, un ancien nom absent de la table.
  it.each([...LEGACY_TIMEZONE_IDS])('%s → %s : même zone pour ICU', (legacy, current) => {
    const zoneOf = (id: string) => new Intl.DateTimeFormat('en', { timeZone: id }).resolvedOptions().timeZone
    expect(zoneOf(current)).toBe(zoneOf(legacy))
  })
})
