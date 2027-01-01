jest.mock('isomorphic-dompurify')

import { describe, it, expect, jest, beforeAll, afterAll, beforeEach } from '@jest/globals'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import sharp from 'sharp'
import { sessionClaims } from '../helpers/auth'
import { query } from '../../db'
import { testServer } from '../helpers/test-server'
import { swapOrganizationLogo } from '../../services/organization.service'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'
const ADMIN_PATH = '/api/admin/settings/organization/icon'
const SETUP_PATH = '/api/setup/organization/icon'

const RED = { r: 255, g: 0, b: 0 }
const BLUE = { r: 0, g: 0, b: 255 }

const solid = (width: number, height: number, background: sharp.Color) =>
  sharp({ create: { width, height, channels: 4, background } })

/** Moitié gauche rouge, moitié droite bleue. */
const redThenBlue = (width: number, height: number) =>
  solid(width, height, RED).composite([
    { input: { create: { width: width / 2, height, channels: 3, background: BLUE } }, left: width / 2, top: 0 },
  ])

async function pixel(png: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  const start = (y * info.width + x) * info.channels
  return [...data.subarray(start, start + info.channels)]
}

/** Couleur dominante, tolérante à la compression JPEG. */
const isColor = ([r, , b]: number[], color: typeof RED) =>
  Math.abs(r - color.r) < 40 && Math.abs(b - color.b) < 40

describe('Icône de l’organisation', () => {
  let adminToken: string
  let userToken: string

  const createUser = async (role: 'admin' | 'user') => {
    const { rows } = await query<{ id: string }>(
      `INSERT INTO users (email, first_name, role) VALUES ($1, 'Test', $2) RETURNING id`,
      [`test-org-icon-${role}-${Date.now()}@example.com`, role],
    )
    return jwt.sign({ ...sessionClaims(), userId: rows[0].id, role }, JWT_SECRET, { expiresIn: '1h' })
  }

  const upload = (file: Buffer, crop?: unknown, filename = 'icone.png') => {
    const req = request(testServer()).post(ADMIN_PATH).set('Authorization', `Bearer ${adminToken}`)
    if (crop !== undefined) req.field('crop', typeof crop === 'string' ? crop : JSON.stringify(crop))
    return req.attach('icon', file, { filename, contentType: 'image/png' })
  }

  const stored = async () => (await query('SELECT * FROM organization_icon')).rows
  const publicVersion = async () =>
    (await request(testServer()).get('/api/public/organization')).body.data.iconVersion

  beforeAll(async () => {
    adminToken = await createUser('admin')
    userToken = await createUser('user')
  })

  beforeEach(async () => {
    await query('DELETE FROM organization_icon')
    // Une autre suite supprime cette ligne : l'ordre d'exécution ne doit pas compter.
    await query("INSERT INTO app_config (key, value) VALUES ('organization_logo', '') ON CONFLICT (key) DO NOTHING")
  })

  afterAll(async () => {
    await query('DELETE FROM organization_icon')
    await query("DELETE FROM users WHERE email LIKE 'test-org-icon-%'")
  })

  it('enregistre les cinq tailles et publie la version', async () => {
    const res = await upload(await solid(600, 600, RED).png().toBuffer())

    expect(res.status).toBe(200)
    const [row] = await stored()
    expect(res.body.data).toEqual({ iconVersion: row.version })
    expect(await publicVersion()).toBe(row.version)
    for (const size of [48, 96, 180, 192, 512]) {
      const meta = await sharp(row[`png_${size}`]).metadata()
      expect([meta.format, meta.width, meta.height]).toEqual(['png', size, size])
    }
  })

  it('remplace l’icône : une seule ligne, version différente', async () => {
    const first = await upload(await solid(100, 100, RED).png().toBuffer())
    const second = await upload(await solid(100, 100, BLUE).png().toBuffer())

    expect(second.body.data.iconVersion).not.toBe(first.body.data.iconVersion)
    const rows = await stored()
    expect(rows).toHaveLength(1)
    expect(isColor(await pixel(rows[0].png_48, 24, 24), BLUE)).toBe(true)
  })

  it('DELETE rétablit l’icône TimePick, y compris rejoué', async () => {
    await upload(await solid(100, 100, RED).png().toBuffer())

    for (let i = 0; i < 2; i++) {
      const res = await request(testServer()).delete(ADMIN_PATH).set('Authorization', `Bearer ${adminToken}`)
      expect(res.status).toBe(204)
    }
    expect(await stored()).toHaveLength(0)
    expect(await publicVersion()).toBe('')
  })

  it('changer puis effacer le logo ne touche pas à l’icône', async () => {
    const { body } = await upload(await solid(100, 100, RED).png().toBuffer())
    await swapOrganizationLogo('https://cdn.example.com/logo.webp')
    await swapOrganizationLogo('')
    expect(await publicVersion()).toBe(body.data.iconVersion)
  })

  it('découpe le cadre demandé', async () => {
    const image = await redThenBlue(600, 200).png().toBuffer()

    expect((await upload(image, { x: 400, y: 0, size: 200 })).status).toBe(200)
    const [row] = await stored()
    expect(isColor(await pixel(row.png_96, 2, 48), BLUE)).toBe(true)
    expect(isColor(await pixel(row.png_96, 93, 48), BLUE)).toBe(true)
  })

  it('redresse une photo de téléphone avant de la découper', async () => {
    // Orientation 6 : stockée 400×200, affichée 200×400, rouge en haut, bleu en bas.
    const photo = await redThenBlue(400, 200).jpeg().withMetadata({ orientation: 6 }).toBuffer()

    expect((await upload(photo, { x: 0, y: 200, size: 200 }, 'photo.jpg')).status).toBe(200)
    const [row] = await stored()
    expect(isColor(await pixel(row.png_96, 48, 4), BLUE)).toBe(true)
    expect(isColor(await pixel(row.png_96, 48, 91), BLUE)).toBe(true)
  })

  it('sans cadre, garde l’image entière, centrée sur fond blanc', async () => {
    expect((await upload(await redThenBlue(600, 200).png().toBuffer())).status).toBe(200)
    const [row] = await stored()
    expect(await pixel(row.png_96, 48, 4)).toEqual([255, 255, 255])
    expect(isColor(await pixel(row.png_96, 4, 48), RED)).toBe(true)
    expect(isColor(await pixel(row.png_96, 91, 48), BLUE)).toBe(true)
  })

  it('rend la transparence blanche', async () => {
    const image = await solid(100, 100, { r: 0, g: 0, b: 0, alpha: 0 }).png().toBuffer()
    expect((await upload(image)).status).toBe(200)
    const [row] = await stored()
    expect(await pixel(row.png_48, 24, 24)).toEqual([255, 255, 255])
  })

  it.each([
    ['dépasse à droite', { x: 101, y: 0, size: 100 }],
    ['dépasse en bas', { x: 0, y: 101, size: 100 }],
    ['position négative', { x: -1, y: 0, size: 100 }],
    ['nombre non entier', { x: 0.5, y: 0, size: 100 }],
    ['taille absente', { x: 0, y: 0 }],
    ['JSON illisible', '{oups'],
  ])('refuse un cadre invalide : %s (400)', async (_label, crop) => {
    const res = await upload(await solid(200, 200, RED).png().toBuffer(), crop)
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
    expect(await stored()).toHaveLength(0)
  })

  it('accepte 48 px de côté, refuse 47 px, image ou cadre (415)', async () => {
    expect((await upload(await solid(48, 48, RED).png().toBuffer())).status).toBe(200)

    const tooSmall = await upload(await solid(47, 47, RED).png().toBuffer())
    const cropTooSmall = await upload(await solid(200, 200, RED).png().toBuffer(), { x: 0, y: 0, size: 47 })
    const tooFlat = await upload(await solid(100, 47, RED).png().toBuffer())
    for (const res of [tooSmall, cropTooSmall, tooFlat]) {
      expect(res.status).toBe(415)
      expect(res.body.error).toEqual({
        code: 'UNSUPPORTED_IMAGE',
        message: "Cette image est trop petite. Utilisez une image d'au moins 48 pixels de côté.",
      })
    }
  })

  it('juge le format sur le contenu : texte, SVG, GIF et fichier tronqué refusés (415), icône en place conservée', async () => {
    const { body } = await upload(await solid(100, 100, RED).png().toBuffer())
    const png = await redThenBlue(600, 600).png().toBuffer()
    const jpeg = await redThenBlue(600, 600).jpeg().toBuffer()
    const files = [
      Buffer.from('pas une image'),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>'),
      await solid(100, 100, RED).gif().toBuffer(),
      png.subarray(0, png.length / 2),
      jpeg.subarray(0, jpeg.length / 2),
    ]
    for (const file of files) {
      const res = await upload(file)
      expect(res.status).toBe(415)
      expect(res.body.error.code).toBe('UNSUPPORTED_IMAGE')
    }
    expect(await publicVersion()).toBe(body.data.iconVersion)
  })

  it('refuse un fichier absent, vide (400) ou trop lourd (413)', async () => {
    const missing = await request(testServer()).post(ADMIN_PATH).set('Authorization', `Bearer ${adminToken}`)
    expect([missing.status, missing.body.error.code]).toEqual([400, 'NO_FILE_RECEIVED'])

    const empty = await upload(Buffer.alloc(0))
    expect([empty.status, empty.body.error.code]).toEqual([400, 'EMPTY_FILE'])

    const heavy = await upload(Buffer.alloc(5 * 1024 * 1024 + 1))
    expect([heavy.status, heavy.body.code]).toEqual([413, 'FILE_TOO_LARGE'])
  })

  it('réserve les routes aux administrateurs', async () => {
    for (const method of ['post', 'delete'] as const) {
      expect((await request(testServer())[method](ADMIN_PATH)).status).toBe(401)
      const res = await request(testServer())[method](ADMIN_PATH).set('Authorization', `Bearer ${userToken}`)
      expect(res.status).toBe(403)
    }
  })

  // En dernier : supprime les administrateurs pour rouvrir l'assistant.
  it('se règle aussi depuis l’assistant d’installation', async () => {
    await query("DELETE FROM users WHERE role = 'admin'")

    const res = await request(testServer())
      .post(SETUP_PATH)
      .field('crop', JSON.stringify({ x: 0, y: 0, size: 100 }))
      .attach('icon', await solid(300, 100, RED).png().toBuffer(), { filename: 'icone.png', contentType: 'image/png' })
    expect(res.status).toBe(200)
    expect(await publicVersion()).toBe(res.body.data.iconVersion)

    expect((await request(testServer()).delete(SETUP_PATH)).status).toBe(204)
    expect(await publicVersion()).toBe('')
  })
})
