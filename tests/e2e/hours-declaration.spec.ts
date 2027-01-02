import { test, expect, type APIRequestContext, type APIResponse, type Page } from '@playwright/test'

/**
 * E2E : déclaration d'heures par un membre (Epic 29, story 29.11).
 *
 * - J1 : déclarer après une activité, sur téléphone, depuis Mon agenda, en
 *   5 actions au plus une fois connecté (NFR-HD2) : « Déclarer des heures »,
 *   ouvrir Début, heure, minutes, « Enregistrer ». La date est celle du jour ;
 *   type et fin (durée) viennent de la déclaration précédente.
 * - J4 : déclarer depuis la page d'un événement, sur ordinateur : événement et
 *   type de l'événement préremplis, même quand la déclaration précédente
 *   portait un autre type.
 *
 * J1 se joue avec la validation par un administrateur (l'heure naît en
 * attente), J4 sans (elle compte tout de suite). Le réglage de l'instance est
 * rétabli en afterAll. Le désactiver valide toutes les heures en attente :
 * J4 est sauté s'il en existe d'autres que celles du test.
 *
 * Le navigateur tourne en America/New_York alors que l'organisation a son
 * propre fuseau : toute heure est choisie et vérifiée dans le fuseau de
 * l'organisation, lu par `GET /api/public/organization`.
 *
 * PRÉCONDITION : ALLOW_TEST_ROUTES=true côté serveur (routes /api/test).
 * Données : un administrateur et un membre jetables, un événement publié, et
 * un second type d'heures si l'instance n'en a qu'un ; tout est supprimé en
 * afterAll, même si la préparation échoue en chemin. Chaque test recrée le
 * membre : supprimer un membre supprime ses heures déclarées, quel que soit
 * l'exercice où elles tombent.
 */

const SERVER = 'http://localhost:3000/api'
const ADMIN_EMAIL = 'e2e-hours-admin@test.local'
const MEMBER_EMAIL = 'e2e-hours-member@test.local'
const BROWSER_TIMEZONE = 'America/New_York'

interface HourType {
  id: string
  name: string
  code: string
  isDefault: boolean
}

interface Seed {
  adminToken: string
  memberToken: string
  memberUser: Record<string, unknown>
  orgTimezone: string
  defaultType: HourType
  eventType: HourType
  eventId: string
  eventName: string
}

let seed: Seed
/** Créations à défaire en afterAll, notées dès qu'elles existent. */
const created: { adminToken: string | null; tempTypeId: string | null; eventId: string | null; validation: boolean | null } = {
  adminToken: null,
  tempTypeId: null,
  eventId: null,
  validation: null,
}

/** Échec explicite d'une requête dont le corps est sans intérêt (suppressions). */
async function done(res: APIResponse, what: string): Promise<void> {
  if (!res.ok()) throw new Error(`${what} : HTTP ${res.status()} ${await res.text()}`)
}

async function ok<T>(res: APIResponse, what: string): Promise<T> {
  if (!res.ok()) throw new Error(`${what} : HTTP ${res.status()} ${await res.text()}`)
  return (await res.json()) as T
}

async function testLogin(request: APIRequestContext, email: string, fullName: string, role: 'admin' | 'user') {
  const created = await request.post(`${SERVER}/test/users`, { data: { email, full_name: fullName, role } })
  const user = await ok<{ data: { id: string } }>(created, `création de ${email}`)
  const login = await ok<{ token: string; user: Record<string, unknown> }>(
    await request.post(`${SERVER}/test/login`, { data: { email } }),
    `connexion de ${email}`,
  )
  return { id: user.data.id, token: login.token, user: login.user }
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

/** Jour (`yyyy-MM-dd`) et heure (0–23) murales dans le fuseau `timeZone`. */
function wallClock(instant: Date, timeZone: string): { day: string; hour: number; minute: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  )
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute) }
}

/**
 * Heure pleine de début choisie aujourd'hui dans le fuseau de l'organisation,
 * telle que début + 15 min soit passé d'au moins 5 min ; `null` entre 00:00 et
 * 00:20, où aucune heure d'aujourd'hui ne convient sans changer la date.
 */
function startHourToday(timeZone: string): { day: string; hour: number } | null {
  const now = new Date()
  const earlier = wallClock(new Date(now.getTime() - 20 * 60_000), timeZone)
  const today = wallClock(now, timeZone)
  return earlier.day === today.day ? { day: today.day, hour: earlier.hour } : null
}

/** Instant ISO d'une heure murale de l'organisation (heure pleine). */
function orgInstant(day: string, hour: number, minute: number, timeZone: string): string {
  // Point fixe : on part de l'heure UTC homonyme et on corrige du décalage observé.
  let guess = Date.parse(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`)
  for (let i = 0; i < 2; i++) {
    const wall = wallClock(new Date(guess), timeZone)
    const wallUtc = Date.parse(`${wall.day}T${String(wall.hour).padStart(2, '0')}:${String(wall.minute).padStart(2, '0')}:00Z`)
    guess += Date.parse(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`) - wallUtc
  }
  return new Date(guess).toISOString()
}

/** Déclaration de la veille (10:00–10:15, heure de l'organisation) : fixe le type et la durée proposés ensuite. */
async function seedPreviousEntry(request: APIRequestContext, hourTypeId: string) {
  const yesterday = wallClock(new Date(Date.now() - 24 * 3_600_000), seed.orgTimezone).day
  await ok(
    await request.post(`${SERVER}/me/hour-entries`, {
      headers: auth(seed.memberToken),
      data: {
        hourTypeId,
        eventId: null,
        startTime: orgInstant(yesterday, 10, 0, seed.orgTimezone),
        endTime: orgInstant(yesterday, 10, 15, seed.orgTimezone),
        comment: null,
      },
    }),
    'déclaration précédente',
  )
}

async function signIn(page: Page) {
  await page.goto('/login')
  await page.evaluate(
    ({ token, user }) => {
      localStorage.setItem('auth_token', token)
      localStorage.setItem('auth_user', JSON.stringify(user))
      localStorage.setItem('loginTime', String(Math.floor(Date.now() / 1000)))
      localStorage.setItem('sessionTTL', '7200')
    },
    { token: seed.memberToken, user: seed.memberUser },
  )
}

const hh = (hour: number) => String(hour).padStart(2, '0')

/** Choisit heure puis minutes 00 dans le sélecteur ouvert ; 2 actions. */
async function pickStart(page: Page, hour: number) {
  await page.getByRole('listbox', { name: 'Heures' }).getByRole('option', { name: hh(hour), exact: true }).click()
  await page.getByRole('listbox', { name: 'Minutes' }).getByRole('option', { name: '00', exact: true }).click()
}

test.use({ timezoneId: BROWSER_TIMEZONE })

/**
 * Membre neuf, invité à l'événement : aucune heure déclarée, quel que soit
 * l'exercice où tomberaient celles d'un test précédent.
 */
async function freshMember(request: APIRequestContext) {
  await done(await request.delete(`${SERVER}/test/users/${encodeURIComponent(MEMBER_EMAIL)}`), 'suppression du membre')
  const member = await testLogin(request, MEMBER_EMAIL, 'E2E Heures Membre', 'user')
  await ok(
    await request.post(`${SERVER}/admin/events/${seed.eventId}/users/${member.id}`, { headers: auth(seed.adminToken) }),
    'invitation du membre',
  )
  seed.memberToken = member.token
  seed.memberUser = member.user
}

/** Réglage « Exiger l'accord d'un administrateur » et nombre de déclarations en attente. */
async function validationSetting(request: APIRequestContext) {
  const { data } = await ok<{ data: { enabled: boolean; pendingEntries: number } }>(
    await request.get(`${SERVER}/admin/hours/validation`, { headers: auth(created.adminToken!) }),
    'lecture du réglage de validation',
  )
  return data
}

async function setValidation(request: APIRequestContext, enabled: boolean) {
  await done(
    await request.put(`${SERVER}/admin/hours/validation`, { headers: auth(created.adminToken!), data: { enabled } }),
    'réglage de validation',
  )
}

type SavedItem = { status?: string; source: string; startTime: string; hourTypeId: string; eventId: string | null }

/**
 * Heures du membre dans l'exercice qui contient `day`. `GET /me/hours` sans
 * exercice lit l'exercice de référence, qui peut ne pas contenir aujourd'hui
 * (entre deux exercices) : on désigne l'exercice explicitement. Sans aucun
 * exercice, la lecture couvre tout l'historique.
 */
async function memberItemsOn(request: APIRequestContext, day: string): Promise<SavedItem[]> {
  const { data: exercises } = await ok<{ data: Array<{ id: string; startsOn: string; endsOn: string }> }>(
    await request.get(`${SERVER}/me/exercises`, { headers: auth(seed.memberToken) }),
    'exercices',
  )
  const covering = exercises.find((e) => e.startsOn <= day && day <= e.endsOn)
  test.skip(!covering && exercises.length > 0, `Aucun exercice ne contient le ${day} : l'heure déclarée n'est lisible dans aucun exercice`)
  const query = covering ? `?exerciseId=${covering.id}` : ''
  const { data } = await ok<{ data: { items: SavedItem[] } }>(
    await request.get(`${SERVER}/me/hours${query}`, { headers: auth(seed.memberToken) }),
    'heures du membre',
  )
  return data.items
}

test.describe('Déclarer des heures (Epic 29)', () => {
  test.beforeAll(async ({ request }) => {
    const admin = await testLogin(request, ADMIN_EMAIL, 'E2E Heures Admin', 'admin')
    created.adminToken = admin.token
    created.validation = (await validationSetting(request)).enabled
    const org = await ok<{ data: { timezone: string } }>(await request.get(`${SERVER}/public/organization`), 'organisation')

    const { data: types } = await ok<{ data: HourType[] }>(
      await request.get(`${SERVER}/admin/hour-types`, { headers: auth(admin.token) }),
      'types d’heures',
    )
    const defaultType = types.find((t) => t.isDefault)!
    let eventType = types.find((t) => !t.isDefault)
    if (!eventType) {
      const taken = new Set(types.map((t) => t.code.toLowerCase()))
      const code = ['Q', 'Z', 'X', 'W', 'K', 'J'].find((c) => !taken.has(c.toLowerCase()))!
      const temp = await ok<{ data: HourType }>(
        await request.post(`${SERVER}/admin/hour-types`, {
          headers: auth(admin.token),
          data: { name: 'E2E Associatives', code, color: 'violet' },
        }),
        'type temporaire',
      )
      eventType = temp.data
      created.tempTypeId = temp.data.id
    }

    const eventName = `E2E Kermesse ${Date.now()}`
    const event = await ok<{ data: { id: string } }>(
      await request.post(`${SERVER}/admin/events`, {
        headers: auth(admin.token),
        data: { name: eventName, hourTypeId: eventType.id },
      }),
      'événement',
    )
    created.eventId = event.data.id
    await ok(await request.put(`${SERVER}/admin/events/${event.data.id}/publish`, { headers: auth(admin.token) }), 'publication')

    seed = {
      adminToken: admin.token,
      memberToken: '',
      memberUser: {},
      orgTimezone: org.data.timezone,
      defaultType,
      eventType,
      eventId: event.data.id,
      eventName,
    }
  })

  // Dans l'ordre des dépendances : le type temporaire ne se supprime qu'une fois
  // l'événement qui l'utilise supprimé. Chaque échec est signalé.
  test.afterAll(async ({ request }) => {
    await done(await request.delete(`${SERVER}/test/users/${encodeURIComponent(MEMBER_EMAIL)}`), 'suppression du membre')
    // Membre déjà supprimé, et ses heures en attente avec lui : rien d'autre n'est validé au passage.
    if (created.validation !== null && (await validationSetting(request)).enabled !== created.validation) {
      await setValidation(request, created.validation)
    }
    if (created.eventId && created.adminToken) {
      await done(await request.delete(`${SERVER}/admin/events/${created.eventId}`, { headers: auth(created.adminToken) }), 'suppression de l’événement')
    }
    if (created.tempTypeId && created.adminToken) {
      await done(await request.delete(`${SERVER}/admin/hour-types/${created.tempTypeId}`, { headers: auth(created.adminToken) }), 'suppression du type temporaire')
    }
    await done(await request.delete(`${SERVER}/test/users/${encodeURIComponent(ADMIN_EMAIL)}`), 'suppression de l’administrateur')
  })

  test('J1 — sur téléphone, depuis Mon agenda, en 5 actions', async ({ page, request }) => {
    const start = startHourToday(seed.orgTimezone)
    test.skip(start === null, "Entre 00:00 et 00:20 (heure de l'organisation), aucune heure d'aujourd'hui n'est déjà passée de 15 min")
    await page.setViewportSize({ width: 390, height: 844 })
    await setValidation(request, true)
    await freshMember(request)
    await seedPreviousEntry(request, seed.eventType.id)
    await signIn(page)
    await page.goto('/me')
    await expect(page.getByRole('heading', { name: 'Mon agenda' })).toBeVisible()

    // Les 5 actions de NFR-HD2 : (1) Déclarer des heures, (2) ouvrir Début,
    // (3) heure, (4) minutes, (5) Enregistrer. Aucune autre action n'est faite
    // dans le formulaire : une action de plus ferait échouer les vérifications
    // de préremplissage ci-dessous.
    await page.getByRole('button', { name: 'Déclarer des heures' }).click()
    const sheet = page.getByRole('dialog', { name: 'Déclarer des heures' })
    await expect(sheet).toBeVisible()
    // Sheet bas sous `md` : collé au bas de l'écran, une fois son entrée animée terminée.
    await expect
      .poll(async () => {
        const box = await sheet.boundingBox()
        return box && Math.round(box.y + box.height)
      })
      .toBe(844)

    await sheet.getByRole('button', { name: 'Début' }).click()
    await pickStart(page, start!.hour)

    // Date du jour ; type et durée de la déclaration précédente.
    await expect(sheet.getByRole('radio', { name: seed.eventType.name })).toBeChecked()
    await expect(sheet.getByRole('button', { name: 'Fin' })).toHaveText(`${hh(start!.hour)}:15`)
    await expect(sheet.getByText('Durée : 0h15')).toBeVisible()

    await sheet.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(
      page.getByText(`Déclaration enregistrée : 0h15, ${seed.eventType.name}. Elle attend la validation d'un administrateur.`),
    ).toBeVisible()

    const saved = (await memberItemsOn(request, start!.day)).find(
      (i) => i.source === 'entry' && Date.parse(i.startTime) === Date.parse(orgInstant(start!.day, start!.hour, 0, seed.orgTimezone)),
    )
    expect(saved).toMatchObject({ hourTypeId: seed.eventType.id, eventId: null, status: 'pending' })
  })

  test("J4 — sur ordinateur, depuis la page de l'événement, événement et type préremplis", async ({ page, request }) => {
    const start = startHourToday(seed.orgTimezone)
    test.skip(start === null, "Entre 00:00 et 00:20 (heure de l'organisation), aucune heure d'aujourd'hui n'est déjà passée de 15 min")
    await page.setViewportSize({ width: 1024, height: 800 })
    await freshMember(request)
    const setting = await validationSetting(request)
    test.skip(setting.enabled && setting.pendingEntries > 0, 'Heures en attente dans cette instance : désactiver la validation les validerait')
    await setValidation(request, false)
    // La déclaration précédente porte le type par défaut : le type de l'événement doit l'emporter.
    await seedPreviousEntry(request, seed.defaultType.id)
    await signIn(page)
    await page.goto(`/me/events/${seed.eventId}`)
    await page.getByRole('button', { name: 'Déclarer des heures' }).click()
    const dialog = page.getByRole('dialog', { name: 'Déclarer des heures' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('combobox', { name: 'Événement (facultatif)' })).toHaveText(seed.eventName)
    await expect(dialog.getByRole('radio', { name: seed.eventType.name })).toBeChecked()

    await dialog.getByRole('button', { name: 'Début' }).click()
    await pickStart(page, start!.hour)
    await expect(dialog.getByRole('button', { name: 'Fin' })).toHaveText(`${hh(start!.hour)}:15`)
    await dialog.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(page.getByText(`Déclaration enregistrée : 0h15, ${seed.eventType.name}.`, { exact: true })).toBeVisible()

    const saved = (await memberItemsOn(request, start!.day)).find(
      (i) => i.source === 'entry' && Date.parse(i.startTime) === Date.parse(orgInstant(start!.day, start!.hour, 0, seed.orgTimezone)),
    )
    expect(saved).toMatchObject({ hourTypeId: seed.eventType.id, eventId: seed.eventId, status: 'validated' })
  })
})
