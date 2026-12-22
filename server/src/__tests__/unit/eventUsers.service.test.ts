import { describe, it, expect, jest, beforeEach } from '@jest/globals'

// Typage pour les mocks
type QueryResult = { rows: Record<string, unknown>[] }
type PoolClient = {
  query: jest.MockedFunction<(query: string, params?: unknown[]) => Promise<QueryResult>>,
  release: jest.Mock
}
const mockQuery = jest.fn() as jest.MockedFunction<(query: string, params?: unknown[]) => Promise<QueryResult>>
const mockGetClient = jest.fn() as jest.MockedFunction<() => Promise<PoolClient>>

jest.mock('../../db', () => ({
  query: mockQuery,
  getClient: mockGetClient
}))

// Importer après le mock
import { eventUsersService } from '../../services/eventUsers.service'

describe('eventUsersService', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe('setEventUsers', () => {
    it('[P0] gère le rollback en cas d\'erreur', async () => {
      const eventId = 'event-123'
      const userIds = ['user-1']

      mockQuery.mockResolvedValueOnce({ rows: [{ id: eventId }] })
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 'user-1' }] })

      const mockClientQuery = jest.fn() as jest.MockedFunction<(query: string, params?: unknown[]) => Promise<QueryResult>>
      mockClientQuery
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockRejectedValueOnce(new Error('DB Error')) // DELETE échoue
      const mockClient = {
        query: mockClientQuery,
        release: jest.fn()
      } as PoolClient
      mockGetClient.mockResolvedValue(mockClient)

      await expect(eventUsersService.setEventUsers(eventId, userIds))
        .rejects.toThrow('DB Error')

      expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK')
      expect(mockClient.release).toHaveBeenCalled()
    })
  })
})
