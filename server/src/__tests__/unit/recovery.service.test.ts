// Mock DB layer pour tester invalidateRecoveryCodes sans Postgres : on capture
// le SQL + les params passés à `query`.
const mockQuery = jest.fn() as jest.Mock
jest.mock('../../db', () => ({
  __esModule: true,
  query: (...args: unknown[]) => mockQuery(...args),
  withTransaction: jest.fn(),
}))

import {
  invalidateRecoveryCodes,
} from '../../services/recovery.service'

describe('recovery.service — invalidateRecoveryCodes', () => {
  beforeEach(() => {
    mockQuery.mockReset()
    mockQuery.mockResolvedValue({ rowCount: 3 })
  })

  it('passe used_at = NOW() sur les codes non utilisés du user (admin_id = $1, used_at IS NULL)', async () => {
    await invalidateRecoveryCodes('user-42')
    expect(mockQuery).toHaveBeenCalledTimes(1)
    const [sql, params] = mockQuery.mock.calls[0] as [string, unknown[]]
    expect(sql).toMatch(/UPDATE\s+admin_recovery_codes/i)
    expect(sql).toMatch(/used_at\s*=\s*NOW\(\)/i)
    expect(sql).toMatch(/used_at\s+IS\s+NULL/i)
    expect(params).toEqual(['user-42'])
  })
})
