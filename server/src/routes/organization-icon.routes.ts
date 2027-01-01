import { Router, type Request, type Response, type NextFunction } from 'express'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { getOrganizationIcon, type IconSize } from '../services/organization-icon.service'
import { getOrganizationSettings } from '../services/organization.service'
import { captureServerError } from '../utils/captureServerError'

const PNG_PATHS: Record<string, IconSize> = {
  '/favicon-96x96.png': 96,
  '/apple-touch-icon.png': 180,
  '/web-app-manifest-192x192.png': 192,
  '/web-app-manifest-512x512.png': 512,
}

interface WebManifest {
  name: string
  short_name: string
  icons: { src: string; sizes: string; type: string; purpose: string }[]
}

/** Conteneur ICO d'une seule image PNG de 48 px : en-tête (6 octets) puis entrée (16 octets). */
function wrapInIco(png: Buffer): Buffer {
  const header = Buffer.alloc(22)
  header.writeUInt16LE(1, 2) // type : icône
  header.writeUInt16LE(1, 4) // nombre d'images
  header.writeUInt8(48, 6) // largeur
  header.writeUInt8(48, 7) // hauteur
  header.writeUInt16LE(1, 10) // plans
  header.writeUInt16LE(32, 12) // bits par pixel
  header.writeUInt32LE(png.length, 14)
  header.writeUInt32LE(header.length, 18) // position de l'image
  return Buffer.concat([header, png])
}

/**
 * Icônes et manifeste de l'instance, à leurs adresses fixes. À monter AVANT les
 * fichiers statiques du client : sans personnalisation, ou si la base ne répond
 * pas, la requête continue vers le fichier TimePick.
 *
 * `clientDist` : dossier du client construit, d'où vient le manifeste d'origine.
 */
export function organizationIconRoutes(clientDist: string): Router {
  const router = Router()

  /** Une icône ne doit jamais rendre une page inutilisable : tout échec retombe sur TimePick. */
  const orTimePick =
    (serve: (req: Request, res: Response) => Promise<boolean>) =>
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        if (await serve(req, res)) return
      } catch (error) {
        console.error('[Organization icon] repli sur TimePick :', req.path, error)
        captureServerError(req, error)
      }
      next()
    }

  const sendPersonalized = (res: Response, type: string, body: Buffer | string) => {
    res.set({
      // Adresse stable, contenu variable : toujours revalider (ETag).
      'Cache-Control': 'no-cache',
      // En développement, l'écran et l'API n'ont pas la même origine.
      'Cross-Origin-Resource-Policy': 'cross-origin',
    })
    res.type(type).send(body)
  }

  router.get(
    '/favicon.ico',
    orTimePick(async (_req, res) => {
      const icon = await getOrganizationIcon(48)
      if (!icon) return false
      res.set('ETag', `"${icon.version}"`)
      sendPersonalized(res, 'image/x-icon', wrapInIco(icon.png))
      return true
    }),
  )

  router.get(
    Object.keys(PNG_PATHS),
    orTimePick(async (req, res) => {
      // Express accepte aussi une autre casse ou une barre finale : pas une adresse d'icône.
      const size = PNG_PATHS[req.path]
      if (!size) return false
      const icon = await getOrganizationIcon(size)
      if (!icon) return false
      res.set('ETag', `"${icon.version}"`)
      sendPersonalized(res, 'image/png', icon.png)
      return true
    }),
  )

  router.get(
    '/site.webmanifest',
    orTimePick(async (_req, res) => {
      const { name, iconVersion } = await getOrganizationSettings()
      const brandName = name.trim()
      if (!brandName && !iconVersion) return false

      const manifest = JSON.parse(await readFile(path.join(clientDist, 'site.webmanifest'), 'utf8')) as WebManifest
      if (brandName) {
        manifest.name = brandName
        manifest.short_name = brandName
      }
      if (iconVersion) {
        manifest.icons = manifest.icons.map((icon) => ({
          ...icon,
          src: `${icon.src}?v=${iconVersion}`,
          // Pas `maskable` : Android rognerait les bords d'une image qui remplit le carré.
          purpose: 'any',
        }))
      }
      // `send` et non `json` : le middleware camelCase renommerait `short_name`.
      sendPersonalized(res, 'application/manifest+json', JSON.stringify(manifest))
      return true
    }),
  )

  return router
}
