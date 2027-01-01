import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { ERROR_CODES } from '@timepick/shared'
import { requireAdmin } from '../middleware/adminAuth'
import { adminActionLimiter, testSendLimiter } from '../middleware/adminActionLimiter'
import {
  getSmtpSettingsHandler,
  saveSmtpSettingsHandler,
  testSmtpConnectionHandler,
  deleteSmtpSettingsHandler
} from '../controllers/settings.controller'
import { getEmailProvidersCatalogHandler } from '../controllers/email-providers-catalog.controller'
import {
  getEmailBrandSettingsHandler,
  patchEmailBrandSettingsHandler,
  resetEmailBrandSettingsHandler,
} from '../controllers/email-brand-settings.controller'
import {
  getEmailTemplateHandler,
  patchEmailTemplateHandler,
  resetAllEmailTemplatesHandler,
  testSendEmailTemplateHandler,
} from '../controllers/email-templates.controller'
import {
  getOrganizationHandler,
  putOrganizationSettingsHandler,
  uploadOrganizationLogoHandler,
  deleteOrganizationLogoHandler,
} from '../controllers/organization.controller'
import {
  uploadOrganizationIconHandler,
  deleteOrganizationIconHandler,
} from '../controllers/organization-icon.controller'
import {
  organizationLogoUpload,
  organizationLogoMulterErrorHandler,
} from '../middleware/organizationLogoUpload'
import {
  getTimezonesHandler,
  getTimezoneUsageHandler,
  putTimezoneHandler,
} from '../controllers/timezone-settings.controller'
import { getSharingSettingsHandler, postReferencesSentHandler, putSharingSettingsHandler } from '../controllers/sharing.controller'

const router = Router()

// Toutes les routes settings nécessitent l'authentification admin
router.use(requireAdmin)

// SMTP settings CRUD + test
router.get('/smtp', getSmtpSettingsHandler)
router.put('/smtp', saveSmtpSettingsHandler)
router.delete('/smtp', deleteSmtpSettingsHandler)
router.post('/smtp/test', testSmtpConnectionHandler)

// Chantier email-providers (B2) — catalogue des fournisseurs HTTP (contrat §1/§3.1), aucun secret
router.get('/email-providers', getEmailProvidersCatalogHandler)

// Email brand identity (singleton — used by renderEmail() shell)
router.get('/email-brand', getEmailBrandSettingsHandler)
router.patch('/email-brand', patchEmailBrandSettingsHandler)
router.post('/email-brand/reset', adminActionLimiter, resetEmailBrandSettingsHandler)

// Email templates (per-key bodies — used by E2.S4 and E2.S5 admin UI)
router.post('/email-templates/reset-all', adminActionLimiter, resetAllEmailTemplatesHandler)
router.get('/email-templates/:templateKey', getEmailTemplateHandler)
router.patch('/email-templates/:templateKey', patchEmailTemplateHandler)
router.post(
  '/email-templates/:templateKey/test-send',
  testSendLimiter,
  testSendEmailTemplateHandler,
)

// Chantier A1 — identité de l'organisation (contrat §Q1-Q4)
router.get('/organization', getOrganizationHandler)
router.put('/organization', putOrganizationSettingsHandler)

// Fuseau de l'organisation (AD-2/AD-3) : route d'écriture dédiée, le PUT
// organisation ci-dessus ne le touche pas. `usage` décide de la confirmation
// avant un changement (FR82) ; pas de miroir setup.
router.get('/timezones', getTimezonesHandler)
router.get('/timezone/usage', getTimezoneUsageHandler)
router.put('/timezone', putTimezoneHandler)

// « Aider à améliorer TimePick » : accord de l'administrateur
router.get('/sharing', getSharingSettingsHandler)
router.put('/sharing', putSharingSettingsHandler)
router.post('/sharing/references-sent', postReferencesSentHandler)

// Même profil que `uploadLimiter` (uploads.routes.ts:18-24) — 30 requêtes/min/IP.
const organizationImageLimiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes, réessayez dans une minute', code: ERROR_CODES.RATE_LIMITED },
})

router.post(
  '/organization/logo',
  organizationImageLimiter,
  organizationLogoUpload.single('logo'),
  uploadOrganizationLogoHandler,
)
router.delete('/organization/logo', deleteOrganizationLogoHandler)
router.post(
  '/organization/icon',
  organizationImageLimiter,
  organizationLogoUpload.single('icon'),
  uploadOrganizationIconHandler,
)
router.delete('/organization/icon', deleteOrganizationIconHandler)

// Multer errors (LIMIT_FILE_SIZE, etc.) on `/organization/logo` and
// `/organization/icon` reach here via `next(err)`. Every other route above already try/catches internally.
router.use(organizationLogoMulterErrorHandler)

export default router
