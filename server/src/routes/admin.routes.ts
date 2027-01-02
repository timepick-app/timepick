import { ERROR_CODES } from '@timepick/shared'
import { Router, type Request, type Response, type NextFunction } from 'express'
import multer, { MulterError } from 'multer'
import { requireAdmin } from '../middleware/adminAuth'
import {
  getUsers,
  getUserDetails,
  createUser,
  updateUser,
  deleteUser,
  exportUsers,
  bulkDeleteUsers,
  importUsers,
  revokeUserSessions
} from '../controllers/admin.controller'
import { adminActionLimiter } from '../middleware/adminActionLimiter'
import { getAllEventsStats } from '../controllers/stats.controller'
import { getBookingTimestamps, getEngagement, getEventActivity } from '../controllers/analytics.controller'
import * as configController from '../controllers/config.controller'
import { validateUserEmail } from '../controllers/emailValidator.controller'
import { getEditorContextHandler } from '../controllers/editor-context.controller'
import * as exportController from '../controllers/export.controller'
import * as exercisesController from '../controllers/exercises.controller'
import * as hourTypesController from '../controllers/hour-types.controller'
import * as hoursController from '../controllers/hours.controller'
import * as adminBookingsController from '../controllers/admin-bookings.controller'
import * as hourEntriesController from '../controllers/hour-entries.controller'
import * as hourValidationController from '../controllers/hour-validation.controller'
import * as feedbackController from '../controllers/feedback.controller'
import * as memberGroupsController from '../controllers/member-groups.controller'

const router = Router()

const uploadCsv = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
})

// Apply admin middleware to all routes
router.use(requireAdmin)

// Statistics
router.get('/stats', getAllEventsStats)

// Analytics (tableau de bord)
router.get('/analytics/bookings-raw', getBookingTimestamps)
router.get('/analytics/engagement', getEngagement)
router.get('/analytics/event-activity', getEventActivity)

// User management
router.get('/users', getUsers)
router.get('/users/export', exportUsers) // Must be before :id route
router.get('/users/validate-email', validateUserEmail) // Must be before :id route
router.get('/users/:id', getUserDetails)
// Heures d'un membre (FR99, FR100) : aucun limiteur (AD-6, ressaisie de fiches papier)
router.get('/users/:id/hours', hoursController.getMemberHours)
router.get('/users/:id/events', hoursController.getMemberEvents)
router.get('/users/:id/hour-entries/last', hoursController.getMemberLastHourEntry)
router.post('/users/:id/hour-entries', hourEntriesController.createMemberHourEntry)
// Validation des heures déclarées
router.get('/hour-entries', hourValidationController.getHourEntries)
router.get('/hour-entries/pending/count', hourValidationController.getPendingHourEntriesCount)
router.get('/hour-entries/:id', hourValidationController.getHourEntry)
router.post('/hour-entries/validation', hourValidationController.validateHourEntries)
router.post('/hour-entries/:id/rejection', hourValidationController.rejectHourEntry)
router.get('/hours/validation', hourValidationController.getHourValidationSetting)
router.put('/hours/validation', hourValidationController.updateHourValidationSetting)
router.put('/hour-entries/:id', hourEntriesController.updateMemberHourEntry)
router.delete('/hour-entries/:id', hourEntriesController.deleteMemberHourEntry)
router.post('/users', createUser)
router.put('/users/:id', updateUser)
// « Déconnecter partout » (AD-9) : révoque toutes les sessions du compte
router.post('/users/:id/revoke-sessions', adminActionLimiter, revokeUserSessions)
router.delete('/users/:id', deleteUser)
router.post('/users/bulk-delete', bulkDeleteUsers)
router.post('/users/import', uploadCsv.single('file'), importUsers)

// Groupes de membres
router.get('/member-groups', memberGroupsController.listMemberGroups)
router.post('/member-groups', memberGroupsController.createMemberGroup)
router.put('/member-groups/visibility', memberGroupsController.updateMemberGroupsVisibility) // Must be before :id route
router.put('/member-groups/:id', memberGroupsController.renameMemberGroup)
router.delete('/member-groups/:id', memberGroupsController.deleteMemberGroup)
router.post('/member-groups/:id/members', memberGroupsController.addMemberGroupMembers)
router.post('/member-groups/:id/members/remove', memberGroupsController.removeMemberGroupMembers)

// Configuration management
router.get('/config/polling-interval', configController.getPollingInterval)
router.put('/config/polling-interval', configController.updatePollingInterval)
router.get('/config/magic-link', configController.getMagicLinkConfig)
router.put('/config/magic-link', configController.updateMagicLinkConfig)

// Exercices (heures & présences)
router.get('/exercises', exercisesController.listExercises)
router.post('/exercises', exercisesController.createExercise)
router.put('/exercises/:id', exercisesController.updateExercise)
router.delete('/exercises/:id', exercisesController.deleteExercise)
router.put('/exercises/:id/reference', exercisesController.setReferenceExercise)

// Types d'heures
router.get('/hour-types', hourTypesController.listHourTypes)
router.post('/hour-types', hourTypesController.createHourType)
router.put('/hour-types/:id', hourTypesController.updateHourType)
router.put('/hour-types/:id/default', hourTypesController.setDefaultHourType)
router.get('/hour-types/:id/usage', hourTypesController.getHourTypeUsage)
router.delete('/hour-types/:id', hourTypesController.deleteHourType)

// Heures réalisées (heures & présences)
router.get('/hours', hoursController.getHoursTable)
router.get('/hours/export', hoursController.exportHours)
router.get('/hours/impact', hoursController.getHoursImpact)
router.get('/hours/reclassification', hoursController.getReclassification)

// Présence des inscrits (heures & présences)
router.put('/bookings/:id/attendance', hoursController.setAttendance)

// Inscription et retrait d'un membre par un administrateur
router.post('/slots/:id/bookings', adminBookingsController.createBooking)
router.delete('/bookings/:id', adminBookingsController.deleteBooking)

// Signalements des utilisateurs
router.get('/feedback', feedbackController.listFeedback)
router.get('/feedback/:id', feedbackController.getFeedback)
router.patch('/feedback/:id', feedbackController.updateFeedbackStatus)
router.post('/feedback/:id/forward', adminActionLimiter, feedbackController.retryFeedbackForward)

// Editor context
router.get('/editor-context', getEditorContextHandler)

// Export
router.get('/events/:id/export/reservations', exportController.exportEventReservations)

router.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof MulterError) {
    const tooBig = err.code === 'LIMIT_FILE_SIZE'
    res.status(tooBig ? 413 : 400).json({
      error: tooBig ? 'Fichier trop volumineux (max 5 Mo)' : 'Erreur upload — fichier invalide',
      code: tooBig ? ERROR_CODES.FILE_TOO_LARGE : ERROR_CODES.UPLOAD_INVALID_FILE,
    })
    return
  }
  next(err)
})

export default router
