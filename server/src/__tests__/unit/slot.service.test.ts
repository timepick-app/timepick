import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import type { SlotDiff } from '../../utils/slot-diff'
import { deleteSlotBodySchema } from '../../validators/slot.validator'

// Typage pour les mocks
type QueryResult = { rows: Record<string, unknown>[] }
const mockQuery = jest.fn() as jest.MockedFunction<(query: string, params?: unknown[]) => Promise<QueryResult>>
const mockSendSlotCancellationEmail = jest.fn() as jest.MockedFunction<() => Promise<boolean>>
const mockSendSlotModificationEmail = jest.fn() as jest.MockedFunction<
  (
    recipients: Array<{ email: string; firstName: string; lastName?: string | null }>,
    slot: { id: string; eventName: string; eventId: string },
    diff: SlotDiff,
  ) => Promise<{ notified: number; failed: number }>
>

jest.mock('../../db', () => ({
  query: mockQuery,
  // withTransaction exécute le callback avec un client dont .query est mockQuery,
  // sans BEGIN/COMMIT réel — l'ordre des mockResolvedValueOnce devient
  // verrou (FOR UPDATE) → SELECT users → DELETE.
  withTransaction: jest.fn((callback: (client: { query: typeof mockQuery }) => unknown) =>
    callback({ query: mockQuery })
  )
}))

jest.mock('../../services/email.service', () => ({
  sendSlotCancellationEmail: mockSendSlotCancellationEmail,
  sendSlotModificationEmail: mockSendSlotModificationEmail,
}))

// Importer après les mocks
import { slotService } from '../../services/slot.service'

describe('slotService', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // Default : sendSlotModificationEmail résout silencieusement sans envoi SMTP.
    mockSendSlotModificationEmail.mockResolvedValue({ notified: 0, failed: 0 })
  })

  describe('createSlot', () => {
    it('[P0] refuse un début dans le passé avec SLOT_START_IN_PAST, sans écrire', async () => {
      await expect(slotService.createSlot({
        eventId: 'event-123',
        startTime: new Date(Date.now() - 3600_000),
        endTime: new Date(Date.now() + 3600_000),
        capacity: 5,
      })).rejects.toMatchObject({ statusCode: 400, code: 'SLOT_START_IN_PAST' })
      expect(mockQuery).not.toHaveBeenCalled()
    })
  })

  describe('getSlotsByEvent', () => {
    it('[P1] propage volunteers depuis les rows (annulé avec réservants inclus)', async () => {
      const mockSlots = [
        { id: 'slot-1', cancelled_at: '2026-05-01T00:00:00Z', volunteers: [{ id: 'u1', name: 'Alice Martin' }] },
        { id: 'slot-2', cancelled_at: null, volunteers: null }
      ]
      mockQuery.mockResolvedValue({ rows: mockSlots })

      const result = await slotService.getSlotsByEvent('event-123')

      expect(result[0].volunteers).toEqual([{ id: 'u1', name: 'Alice Martin' }])
      expect(result[1].volunteers).toBeNull()
    })
  })

  describe('updateSlot', () => {
    it('[P0] met à jour plusieurs champs simultanément', async () => {
      // Explicitly reset mock to avoid pollution from previous tests
      mockQuery.mockReset()
      const beforeRow = {
        cancelled_at: null,
        start_time: new Date('2026-06-15T08:00:00.000Z'), // original — sera différent après UPDATE
        end_time: new Date('2026-06-15T11:00:00.000Z'),
        description: null as string | null,
      }
      mockQuery.mockResolvedValueOnce({ rows: [beforeRow] }) // SELECT FOR UPDATE
      mockQuery.mockResolvedValueOnce({ rows: [{ count: '2' }] }) // 2 bookings
      const mockUpdatedSlot = {
        id: 'slot-123',
        capacity: 8,
        start_time: new Date('2026-06-15T09:00:00.000Z'), // modifié → diff détecte 'start_time'
        end_time: new Date('2026-06-15T11:00:00.000Z'),
        event_id: 'event-123',
        created_at: new Date(),
        updated_at: new Date(),
        current_bookings: 2,
        description: null,
      }
      mockQuery.mockResolvedValueOnce({ rows: [mockUpdatedSlot] }) // UPDATE RETURNING *
      // diff non vide ['start_time'] + 2 bookings → dispatch → SELECT recipients (post-commit)
      mockQuery.mockResolvedValueOnce({ rows: [
        { email: 'a@test.com', first_name: 'Alice', last_name: null, event_name: 'Test Event' },
        { email: 'b@test.com', first_name: 'Bob',   last_name: null, event_name: 'Test Event' },
      ] })

      const result = await slotService.updateSlot('slot-123', {
        capacity: 8,
        startTime: new Date('2026-06-15T09:00:00.000Z')
      })

      expect(result.slot.capacity).toBe(8)

      // I2 — dispatch appelé exactement une fois avec les bons recipients et diff.fields
      expect(mockSendSlotModificationEmail).toHaveBeenCalledTimes(1)
      const [callRecipients, , callDiff] = mockSendSlotModificationEmail.mock.calls[0]
      expect(callRecipients).toEqual([
        { email: 'a@test.com', firstName: 'Alice', lastName: null },
        { email: 'b@test.com', firstName: 'Bob',   lastName: null },
      ])
      expect(callDiff.fields).toContain('start_time')
    })

    it('[P0] lance Error si capacité réduite sous le nombre de réservations', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ // SELECT FOR UPDATE
        cancelled_at: null,
        start_time: new Date('2026-06-15T08:00:00.000Z'),
        end_time: new Date('2026-06-15T10:00:00.000Z'),
        description: null as string | null,
      }] })
      mockQuery.mockResolvedValueOnce({ rows: [{ count: '3' }] }) // 3 réservations existantes

      await expect(slotService.updateSlot('slot-123', { capacity: 2 }))
        .rejects.toThrow('Impossible de réduire la capacité en dessous du nombre de réservations actuelles (3)')
    })

    it('[P1] autorise la réduction de capacité si supérieur aux réservations', async () => {
      const slotTime = { start_time: new Date('2026-06-15T08:00:00.000Z'), end_time: new Date('2026-06-15T10:00:00.000Z') }
      mockQuery.mockResolvedValueOnce({ rows: [{ cancelled_at: null, description: null as string | null, ...slotTime }] }) // SELECT FOR UPDATE
      mockQuery.mockResolvedValueOnce({ rows: [{ count: '3' }] })
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'slot-123', capacity: 5, description: null, ...slotTime }] }) // UPDATE RETURNING *

      const result = await slotService.updateSlot('slot-123', { capacity: 5 })

      // capacity seule (non surveillée) → diff vide → pas de dispatch
      expect(result.slot.capacity).toBe(5)
    })

    it('[P1] autorise l\'augmentation de capacité', async () => {
      const slotTime = { start_time: new Date('2026-06-15T08:00:00.000Z'), end_time: new Date('2026-06-15T10:00:00.000Z') }
      mockQuery.mockResolvedValueOnce({ rows: [{ cancelled_at: null, description: null as string | null, ...slotTime }] }) // SELECT FOR UPDATE
      mockQuery.mockResolvedValueOnce({ rows: [{ count: '2' }] })
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'slot-123', capacity: 10, description: null, ...slotTime }] }) // UPDATE RETURNING *

      const result = await slotService.updateSlot('slot-123', { capacity: 10 })

      // capacity seule (non surveillée) → diff vide → pas de dispatch
      expect(result.slot.capacity).toBe(10)
    })

    it('[P1] lance Error si aucun champ à mettre à jour', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ // SELECT FOR UPDATE
        cancelled_at: null,
        start_time: new Date('2026-06-15T08:00:00.000Z'),
        end_time: new Date('2026-06-15T10:00:00.000Z'),
        description: null as string | null,
      }] })
      mockQuery.mockResolvedValueOnce({ rows: [{ count: '0' }] }) // COUNT avant le guard "aucun champ"
      await expect(slotService.updateSlot('slot-123', {}))
        .rejects.toThrow('Aucun champ à mettre à jour')
    })
  })

  describe('cancelSlot', () => {
    // F-B (post-5b-defer-a-L3-data-F-B) — un envoi qui *rejette* (exception hors
    // du contrat interne de sendSlotCancellationEmail) doit être comptabilisé dans
    // le log d'alerte, pas seulement les retours `false`.
    it('[P1] comptabilise les rejets de sendSlotCancellationEmail dans les échecs (F-B)', async () => {
      const usersToNotify = [
        { email: 'user1@example.com', first_name: 'User One', event_name: 'Test Event', event_id: 'evt-uuid-123', start_time: new Date(), end_time: new Date() }
      ]

      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'slot-123' }] }) // FOR UPDATE lock
      mockQuery.mockResolvedValueOnce({ rows: usersToNotify })
      mockQuery.mockResolvedValueOnce({ rows: [] }) // Delete

      mockSendSlotCancellationEmail.mockRejectedValue(new Error('boom'))
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})

      const result = await slotService.cancelSlot('slot-123')

      expect(result.cancelled).toBe(true)
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('1 email(s) de notification ont échoué'),
        expect.objectContaining({
          rejections: expect.arrayContaining([expect.any(Error)])
        })
      )

      warnSpy.mockRestore()
    })

    // Plan 5b defer-A L3-data-F (2026-05-26) — propagation du motif d'annulation
    // optionnel saisi par l'admin via la modale `SlotDeleteDialog` jusqu'à
    // `sendSlotCancellationEmail`. Vérifie les 3 cas : motif fourni → propagé,
    // motif omis → undefined côté email, motif vide après trim → undefined.
    it('[P1] propage cancellationReason à sendSlotCancellationEmail quand fourni', async () => {
      const usersToNotify = [{
        email: 'user1@example.com',
        first_name: 'User One',
        event_name: 'Test Event',
        event_id: 'evt-uuid-123',
        start_time: new Date('2026-06-15T09:30:00Z'),
        end_time: new Date('2026-06-15T11:30:00Z')
      }]

      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'slot-123' }] }) // FOR UPDATE lock
      mockQuery.mockResolvedValueOnce({ rows: usersToNotify })
      mockQuery.mockResolvedValueOnce({ rows: [] }) // Delete
      mockSendSlotCancellationEmail.mockResolvedValue(true)

      await slotService.cancelSlot('slot-123', 'Événement reporté')

      expect(mockSendSlotCancellationEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          cancellationReason: 'Événement reporté',
        })
      )
    })

    // Plan 5b defer-A L3-data-F — Patch step-04 finding AC12 (couverture I/O
     // Matrix scenario "Motif > 500 chars"). Vérifie le bound exact du schema
     // Zod consommé par le controller DELETE.
    describe('deleteSlotBodySchema bound 500 chars', () => {
      it('accepte exactement 500 caractères', () => {
        const reason = 'a'.repeat(500)
        const result = deleteSlotBodySchema.parse({ cancellationReason: reason })
        expect(result.cancellationReason).toBe(reason)
      })

      it('rejette 501 caractères', () => {
        const reason = 'a'.repeat(501)
        expect(() => deleteSlotBodySchema.parse({ cancellationReason: reason })).toThrow(
          /500 caractères/
        )
      })

      it('accepte 502 caractères avec 2 espaces aux bords (trim avant max)', () => {
        // Zod trim s'applique avant max → 502 visibles devient 500 après trim
        const reason = ' ' + 'a'.repeat(500) + ' '
        const result = deleteSlotBodySchema.parse({ cancellationReason: reason })
        expect(result.cancellationReason).toBe('a'.repeat(500))
      })

      it('accepte body absent (parameter optional)', () => {
        const result = deleteSlotBodySchema.parse({})
        expect(result.cancellationReason).toBeUndefined()
      })
    })

    it('[P1] propage cancellationReason=undefined quand omis (annulation user-side)', async () => {
      const usersToNotify = [{
        email: 'user1@example.com',
        first_name: 'User One',
        event_name: 'Test Event',
        event_id: 'evt-uuid-123',
        start_time: new Date('2026-06-15T09:30:00Z'),
        end_time: new Date('2026-06-15T11:30:00Z')
      }]

      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'slot-123' }] }) // FOR UPDATE lock
      mockQuery.mockResolvedValueOnce({ rows: usersToNotify })
      mockQuery.mockResolvedValueOnce({ rows: [] }) // Delete
      mockSendSlotCancellationEmail.mockResolvedValue(true)

      await slotService.cancelSlot('slot-123')

      const call: any = mockSendSlotCancellationEmail.mock.calls[0]
      expect(call[0].cancellationReason).toBeUndefined()
    })

    // spec-cancellation-notification-reliability — marqueur durable
    // bookings.cancellation_notified_at : posé UNIQUEMENT sur les envois réussis.
    it('[P0] marque cancellation_notified_at sur les bookings dont l\'envoi a réussi', async () => {
      const usersToNotify = [
        { booking_id: 'bk-1', email: 'u1@example.com', first_name: 'U1', event_name: 'E', event_id: 'evt-uuid-123', start_time: new Date('2026-06-15T09:00:00Z'), end_time: new Date('2026-06-15T11:00:00Z') },
        { booking_id: 'bk-2', email: 'u2@example.com', first_name: 'U2', event_name: 'E', event_id: 'evt-uuid-123', start_time: new Date('2026-06-15T09:00:00Z'), end_time: new Date('2026-06-15T11:00:00Z') },
      ]
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'slot-123' }] }) // FOR UPDATE lock
      mockQuery.mockResolvedValueOnce({ rows: usersToNotify })        // SELECT users (+ b.id)
      mockQuery.mockResolvedValueOnce({ rows: [] })                  // UPDATE soft-delete
      mockQuery.mockResolvedValue({ rows: [] })                      // marqueurs (post-commit)
      mockSendSlotCancellationEmail.mockResolvedValue(true)

      const result = await slotService.cancelSlot('slot-123', 'Reporté')
      expect(result).toEqual({ cancelled: true, hadReservations: true, notified: 2, failed: 0 })

      const markerCalls = mockQuery.mock.calls.filter(
        ([sql]) => typeof sql === 'string' && sql.includes('UPDATE bookings SET cancellation_notified_at')
      )
      expect(markerCalls).toHaveLength(2)
      expect(markerCalls.map(([, params]) => (params as string[])[0]).sort()).toEqual(['bk-1', 'bk-2'])
      // Le garde d'idempotence est présent dans la requête de marquage.
      expect(markerCalls[0][0]).toEqual(expect.stringContaining('AND cancellation_notified_at IS NULL'))
    })
  })
})
