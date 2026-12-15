import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { ERROR_CODES } from '@timepick/shared'
import { requireAuth } from '../middleware/auth.middleware'
import * as meController from '../controllers/me.controller'
import * as hourEntriesController from '../controllers/hour-entries.controller'
import { listExercises } from '../controllers/exercises.controller'
import { getPollingInterval } from '../controllers/config.controller'

const router = Router()

// Toutes les routes /api/me/* requièrent un membre authentifié (isAuthenticated).
// Aucun check de rôle : un admin membre y a également accès (cadrage §3.4).
// Ne PAS passer requireAuth dans app.use(...) — la garde est au niveau routeur (D6).
router.use(requireAuth)

/**
 * Écritures d'heures déclarées (AD-6) : 120 par minute et par membre. Invisible
 * pour un humain, ne sert qu'à arrêter un script ; aucun limiteur côté admin.
 * Monté après `requireAuth` : `req.user` est toujours présent.
 */
const hourEntryWriteLimiter = rateLimit({
  windowMs: 60_000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `hour-entries:${req.user!.userId}`,
  message: {
    error: {
      code: ERROR_CODES.RATE_LIMITED,
      message:
        "Trop d'enregistrements en une minute. Votre saisie est toujours à l'écran : patientez un instant, puis réessayez.",
    },
  },
})

router.get('/events', meController.getMyEvents)
router.get('/profile', meController.getMyProfile)
router.patch('/profile', meController.updateMyProfile)
router.get('/slots', meController.getMySlots)
router.get('/hours', meController.getMyHours)
router.get('/hour-types', meController.getMyHourTypes)
router.get('/hour-entries/last', meController.getMyLastHourEntry)
router.post('/hour-entries', hourEntryWriteLimiter, hourEntriesController.createMyHourEntry)
router.put('/hour-entries/:id', hourEntryWriteLimiter, hourEntriesController.updateMyHourEntry)
router.delete('/hour-entries/:id', hourEntryWriteLimiter, hourEntriesController.deleteMyHourEntry)
router.get('/exercises', listExercises)
// Lecture seule de la fréquence de rafraîchissement : le calendrier membre en a besoin.
// L'écriture reste réservée à `PUT /api/admin/config/polling-interval`.
router.get('/config/polling-interval', getPollingInterval)
router.get('/available-slots', meController.getMyAvailableSlots)

export default router
