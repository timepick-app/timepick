import { describe, it, expect, jest, beforeEach } from '@jest/globals'

/**
 * Ordre « e-mail après COMMIT » de `setAttendance` (AD-6). Le test
 * d'intégration ne voit pas le COMMIT (`withTransaction` y réutilise la
 * transaction de test) : ici, `withTransaction` est simulé pour exécuter le
 * callback puis réussir ou échouer comme le ferait le COMMIT.
 */

type Callback = (client: { query: (sql: string) => Promise<unknown> }) => Promise<unknown>

const mockWithTransaction = jest.fn<(callback: Callback) => Promise<unknown>>()
jest.mock('../../db', () => ({
  __esModule: true,
  withTransaction: (callback: Callback) => mockWithTransaction(callback),
}))

const mockSendAttendanceEmail = jest.fn<(data: unknown) => Promise<boolean>>()
jest.mock('../../services/email.service', () => ({
  __esModule: true,
  sendAttendanceEmail: (data: unknown) => mockSendAttendanceEmail(data),
}))

import { setAttendance } from '../../services/attendance.service'

/** Client dont la lecture verrouillée trouve une réservation comptable présente, et dont l'UPDATE écrit une ligne. */
const changingClient = {
  query: async (sql: string) =>
    sql.trimStart().startsWith('UPDATE')
      ? { rowCount: 1, rows: [] }
      : {
          rowCount: 1,
          rows: [
            {
              is_absent: false,
              accountable: true,
              email: 'membre@example.com',
              first_name: 'Camille',
              last_name: 'Martin',
              event_name: 'Kermesse',
              slot_date: '21/11/2026',
              slot_time: '14h00 → 16h00',
            },
          ],
        },
}

describe('setAttendance — e-mail après COMMIT', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSendAttendanceEmail.mockResolvedValue(true)
  })

  it("COMMIT en échec : l'erreur remonte et aucun e-mail ne part", async () => {
    mockWithTransaction.mockImplementation(async (callback) => {
      await callback(changingClient)
      throw new Error('COMMIT failed')
    })

    await expect(setAttendance('booking-1', true, 'admin-1')).rejects.toThrow('COMMIT failed')
    expect(mockSendAttendanceEmail).not.toHaveBeenCalled()
  })

  it("COMMIT réussi : un e-mail, envoyé une fois la transaction rendue", async () => {
    const order: string[] = []
    mockWithTransaction.mockImplementation(async (callback) => {
      const result = await callback(changingClient)
      order.push('commit')
      return result
    })
    mockSendAttendanceEmail.mockImplementation(async () => {
      order.push('send')
      return true
    })

    const result = await setAttendance('booking-1', true, 'admin-1')

    expect(result).toEqual({ bookingId: 'booking-1', isAbsent: true, changed: true })
    expect(order).toEqual(['commit', 'send'])
    expect(mockSendAttendanceEmail).toHaveBeenCalledWith({
      absent: true,
      userEmail: 'membre@example.com',
      userFirstName: 'Camille',
      userLastName: 'Martin',
      eventName: 'Kermesse',
      slotDate: '21/11/2026',
      slotTime: '14h00 → 16h00',
    })
  })
})
