import { z } from 'zod'
import type { AttendanceUpdate } from '@timepick/shared'

/** Corps de `PUT /api/admin/bookings/:id/attendance`. */
export const attendanceUpdateSchema = z.object({
  absent: z.boolean({ error: 'absent : booléen attendu (true pour marquer absent, false pour rétablir)' }),
}) satisfies z.ZodType<AttendanceUpdate>
