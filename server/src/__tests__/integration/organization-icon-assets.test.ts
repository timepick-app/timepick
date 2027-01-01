jest.mock('isomorphic-dompurify')

import { describe, it, expect, jest, beforeEach, afterEach, afterAll } from '@jest/globals'
import path from 'node:path'
import express from 'express'
import request from 'supertest'
import sharp from 'sharp'
import * as dbModule from '../../db'
import app from '../../app'
import { snakeToCamelMiddleware } from '../../middleware/jsonConverter'
import { organizationIconRoutes } from '../../routes/organization-icon.routes'
import { deleteOrganizationIcon, saveOrganizationIcon } from '../../services/organization-icon.service'

const { query } = dbModule
const CLIENT_PUBLIC = path.resolve(__dirname, '../../../../client/public')

// Même montage qu'en production : routes de l'icône, puis fichiers du client.
const site = express()
site.use(snakeToCamelMiddleware)
site.use(organizationIconRoutes(CLIENT_PUBLIC))
site.use(express.static(CLIENT_PUBLIC))

const IMAGES: [string, string, number][] = [
  ['/favicon.ico', 'image/x-icon', 48],
  ['/favicon-96x96.png', 'image/png', 96],
  ['/apple-touch-icon.png', 'image/png', 180],
  ['/web-app-manifest-192x192.png', 'image/png', 192],
  ['/web-app-manifest-512x512.png', 'image/png', 512],
]
const PATHS = [...IMAGES.map(([url]) => url), '/site.webmanifest']

const get = (url: string) => request(site).get(url).buffer(true).parse((res, done) => {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => done(null, Buffer.concat(chunks)))
})
const manifest = async () => JSON.parse((await get('/site.webmanifest')).body.toString())
const setName = (name: string) =>
  query(
    `INSERT INTO app_config (key, value) VALUES ('organization_name', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [name],
  )
const saveRedIcon = async () =>
  saveOrganizationIcon(
    await sharp({ create: { width: 600, height: 600, channels: 3, background: '#f00' } }).png().toBuffer(),
    undefined,
  )

describe('Adresses fixes de l’icône et du manifeste', () => {
  beforeEach(async () => {
    await deleteOrganizationIcon()
    await setName('')
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })
  afterAll(async () => {
    await deleteOrganizationIcon()
    await setName('')
  })

  it('sans personnalisation, sert les fichiers TimePick', async () => {
    const plain = express().use(express.static(CLIENT_PUBLIC))
    for (const url of PATHS) {
      const res = await get(url)
      expect(res.status).toBe(200)
      expect(res.headers.etag).toBe((await request(plain).get(url)).headers.etag)
    }
  })

  it.each(IMAGES)('%s sert l’icône de l’organisation (%s, %i px)', async (url, type, size) => {
    const version = await saveRedIcon()
    const res = await get(`${url}?v=${version}`)

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe(type)
    expect(res.headers['cache-control']).toBe('no-cache')
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin')

    let png: Buffer = res.body
    if (url.endsWith('.ico')) {
      expect([...png.subarray(0, 8)]).toEqual([0, 0, 1, 0, 1, 0, 48, 48])
      expect(png.readUInt32LE(14)).toBe(png.length - png.readUInt32LE(18))
      png = png.subarray(png.readUInt32LE(18))
    }
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
    expect([info.width, info.height]).toEqual([size, size])
    expect([...data.subarray(0, 3)]).toEqual([255, 0, 0])
  })

  it('répond 304 tant que l’icône ne change pas, 200 après remplacement puis retour à TimePick', async () => {
    await saveRedIcon()
    const etag = (await get('/favicon.ico')).headers.etag
    const revalidate = async () => (await request(site).get('/favicon.ico').set('If-None-Match', etag)).status

    expect(await revalidate()).toBe(304)
    await saveRedIcon()
    expect(await revalidate()).toBe(200)
    await deleteOrganizationIcon()
    expect(await revalidate()).toBe(200)
  })

  it('manifeste : nom seul, l’icône reste celle de TimePick', async () => {
    const original = await manifest()
    await setName('  Chorale du Marais ')

    expect(await manifest()).toEqual({ ...original, name: 'Chorale du Marais', short_name: 'Chorale du Marais' })
    expect((await get('/site.webmanifest')).headers['content-type']).toMatch(/^application\/manifest\+json/)
  })

  it('manifeste : icône sans nom, le nom reste « TimePick » et l’icône n’est pas rognable', async () => {
    const version = await saveRedIcon()
    const { name, icons } = await manifest()

    expect(name).toBe('TimePick')
    expect(icons).toEqual([
      { src: `/web-app-manifest-192x192.png?v=${version}`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `/web-app-manifest-512x512.png?v=${version}`, sizes: '512x512', type: 'image/png', purpose: 'any' },
    ])
  })

  it('base indisponible : sert les fichiers TimePick au lieu d’échouer', async () => {
    await saveRedIcon()
    jest.spyOn(dbModule, 'query').mockRejectedValue(new Error('connexion refusée'))
    jest.spyOn(console, 'error').mockImplementation(() => undefined)

    for (const url of PATHS) {
      const res = await get(url)
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).not.toBe('no-cache')
    }
  })

  it('barre finale ou autre casse : pas une adresse d’icône, aucune requête en base', async () => {
    const spy = jest.spyOn(dbModule, 'query')
    await get('/apple-touch-icon.png/')
    await get('/Favicon-96x96.png')
    expect(spy).not.toHaveBeenCalled()
  })

  it('l’application monte ces routes', async () => {
    await saveRedIcon()
    expect((await request(app).get('/favicon.ico')).headers['content-type']).toBe('image/x-icon')
  })
})
