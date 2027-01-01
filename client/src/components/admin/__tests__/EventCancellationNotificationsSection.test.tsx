import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventCancellationNotificationsSection } from '../EventCancellationNotificationsSection'
import type { PendingNotifications } from '@/hooks/useCancellationNotifications'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

const mockMutate = vi.fn()
let mockQueryData: PendingNotifications | undefined

vi.mock('@/hooks/useCancellationNotifications', () => ({
  useCancellationNotifications: () => ({ data: mockQueryData }),
  useResendCancellationNotifications: () => ({ mutate: mockMutate, isPending: false }),
}))

const onePending: PendingNotifications = {
  pending: 2,
  events: [
    {
      eventId: 'event-a',
      eventName: 'Événement A',
      pendingCount: 2,
      slots: [
        {
          slotId: 'slot-a',
          startTime: '2026-06-15T09:00:00.000Z',
          endTime: '2026-06-15T11:00:00.000Z',
          description: 'Pétanque',
          cancellationReason: 'Reporté',
          recipients: [
            { bookingId: 'bk-1', email: 'alice@example.com', firstName: 'Alice', lastName: null },
            { bookingId: 'bk-2', email: 'bob@example.com', firstName: 'Bob', lastName: null },
          ],
        },
      ],
    },
  ],
}

describe('EventCancellationNotificationsSection (Surface B)', () => {
  beforeEach(() => {
    mockMutate.mockClear()
    mockQueryData = undefined
  })

  it('ne rend rien quand aucune notification en attente pour cet événement', () => {
    mockQueryData = { pending: 0, events: [] }
    render(<EventCancellationNotificationsSection eventId="event-a" />)
    expect(screen.queryByTestId('event-cancellation-notifications-section')).toBeNull()
  })

  it('liste les destinataires en attente quand pending > 0', () => {
    mockQueryData = onePending
    render(<EventCancellationNotificationsSection eventId="event-a" />)

    expect(screen.getByTestId('event-cancellation-notifications-section')).toBeInTheDocument()
    expect(screen.getByText('Alice · alice@example.com')).toBeInTheDocument()
    expect(screen.getByText(/^Bob ·/)).toBeInTheDocument()
    // 09:00Z → 11:00 à Paris (CEST), jamais l'heure du process (05:00 à New York).
    expect(screen.getByText('15/06/2026 · 11:00 → 13:00 · Pétanque')).toBeInTheDocument()
  })

  it.each([null, '  '])('sans description (%j), aucun séparateur orphelin', (description) => {
    const [event] = onePending.events
    mockQueryData = {
      ...onePending,
      events: [{ ...event, slots: [{ ...event.slots[0], description }] }],
    }
    render(<EventCancellationNotificationsSection eventId="event-a" />)

    expect(screen.getByText('15/06/2026 · 11:00 → 13:00')).toBeInTheDocument()
  })

  it('« Renvoyer » est scoppé à l\'événement (mutate(eventId))', async () => {
    mockQueryData = onePending
    render(<EventCancellationNotificationsSection eventId="event-a" />)

    await userEvent.click(screen.getByRole('button', { name: /renvoyer/i }))
    expect(mockMutate).toHaveBeenCalledTimes(1)
    expect(mockMutate).toHaveBeenCalledWith('event-a')
  })
})
