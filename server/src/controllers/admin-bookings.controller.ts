import type { Request, Response } from 'express'
import { z } from 'zod'
import { sendApiError } from '../errors/sendApiError'
import * as adminBookingsService from '../services/admin-bookings.service'
import { bookingNotFound } from '../services/attendance.service'
import { adminBookingRemovalSchema, adminBookingSchema } from '../validators/admin-bookings.validator'

const uuidSchema = z.uuid()

/** POST /api/admin/slots/:id/bookings { userId, notify } — inscrit un membre. */
export const createBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const slotId = uuidSchema.safeParse(req.params.id)
    if (!slotId.success) throw adminBookingsService.slotNotFound()
    const input = adminBookingSchema.parse(req.body)
    res.status(201).json({ data: await adminBookingsService.bookMember(slotId.data, input, req.user!.userId) })
  } catch (error) {
    sendApiError(res, error, { log: 'AdminBookings create', fallback: "Erreur lors de l'inscription du membre" })
  }
}

/** DELETE /api/admin/bookings/:id?notify=true|false — retire un inscrit. */
export const deleteBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const bookingId = uuidSchema.safeParse(req.params.id)
    if (!bookingId.success) throw bookingNotFound()
    const { notify } = adminBookingRemovalSchema.parse(req.query)
    res.json({ data: await adminBookingsService.removeBooking(bookingId.data, notify) })
  } catch (error) {
    sendApiError(res, error, { log: 'AdminBookings delete', fallback: "Erreur lors du retrait de l'inscrit" })
  }
}
