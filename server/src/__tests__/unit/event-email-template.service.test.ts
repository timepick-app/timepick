import { describe, it, expect, jest, beforeEach } from '@jest/globals'

const mockQuery = jest.fn() as jest.MockedFunction<typeof import('../../db').query>
const mockWithTransaction = jest.fn((cb: (client: { query: typeof mockQuery }) => unknown) =>
  cb({ query: mockQuery }),
)

jest.mock('../../db', () => ({
  query: mockQuery,
  withTransaction: mockWithTransaction,
}))

// Import after mock
import { getEventEmailTemplateView } from '../../services/event-email-template.service'
import { TemplateNotFoundError } from '../../services/render-email.service'

const TEST_EVENT_ID = '11111111-1111-1111-1111-111111111111'
const FROZEN_DATE = new Date('2026-05-02T12:00:00.000Z')
const DEFAULT_BODY = '<!-- BODY:START -->default<!-- BODY:END -->'
const CUSTOM_BODY = '<!-- BODY:START -->custom<!-- BODY:END -->'

describe('event-email-template.service', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe('getEventEmailTemplateView', () => {
    it('returns the override as bodyMjml when invitation_mjml is non-NULL and has_event_shell is absent from the row', async () => {
      mockQuery.mockResolvedValue({
        rows: [
          {
            invitation_mjml: CUSTOM_BODY,
            default_body: DEFAULT_BODY,
            invitation_subject: null,
            template_subject: null,
            updated_at: FROZEN_DATE,
          },
        ],
      } as never)

      const view = await getEventEmailTemplateView(TEST_EVENT_ID)

      expect(view.isCustom).toBe(true)
      expect(view.bodyMjml).toBe(CUSTOM_BODY)
      expect(view.defaultBodyMjml).toBe(DEFAULT_BODY)
      expect(view.bodyMjml).not.toBe(view.defaultBodyMjml)
    })

    it('throws TemplateNotFoundError("invitation") when default_body is NULL', async () => {
      mockQuery.mockResolvedValue({
        rows: [
          {
            invitation_mjml: null,
            default_body: null,
            invitation_subject: null,
            template_subject: null,
            updated_at: FROZEN_DATE,
            has_event_shell: false,
          },
        ],
      } as never)

      let caught: unknown
      try {
        await getEventEmailTemplateView(TEST_EVENT_ID)
      } catch (err) {
        caught = err
      }

      expect(caught).toBeInstanceOf(TemplateNotFoundError)
      expect(caught).toMatchObject({ templateKey: 'invitation' })
    })
  })
})
