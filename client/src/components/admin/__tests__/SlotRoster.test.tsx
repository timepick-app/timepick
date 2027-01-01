import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AdminRosterEntry } from '@timepick/shared'
import { SlotRoster } from '../SlotRoster'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setOrgTimezone } from '@/lib/orgTime'

// Process en America/New_York (vitest.config.ts) : organisation posée explicitement.
setOrgTimezone('Europe/Paris')

function entry(overrides: Partial<AdminRosterEntry> & Pick<AdminRosterEntry, 'bookingId'>): AdminRosterEntry {
  return {
    userId: `user-${overrides.bookingId}`,
    name: 'Alice Bernard',
    isAbsent: false,
    isAccountable: false,
    attendanceChangedAt: null,
    attendanceChangedBy: null,
    adminBookedAt: null,
    adminBookedBy: null,
    ...overrides,
  }
}

function renderRoster(
  roster: AdminRosterEntry[] | null,
  props: { currentBookings?: number; capacity?: number; pendingBookingId?: string | null } = {},
) {
  const onSetAttendance = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <SlotRoster
          roster={roster}
          currentBookings={props.currentBookings ?? roster?.length ?? 0}
          capacity={props.capacity ?? 5}
          // Inscription et retrait : voir SlotBookMember.test.tsx.
          management={{
            eventId: 'e1',
            slot: { id: 's1', startTime: '2027-01-06T09:00:00Z', endTime: '2027-01-06T11:00:00Z' },
            blockedReason: 'Créneau annulé',
            ended: false,
          }}
          onSetAttendance={onSetAttendance}
          pendingBookingId={props.pendingBookingId}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { onSetAttendance }
}

describe('SlotRoster', () => {
  it('rend une ligne par inscrit, avec nom et initiales', () => {
    renderRoster([entry({ bookingId: 'b1' }), entry({ bookingId: 'b2', name: 'Léa Martin' })])

    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('Alice Bernard')).toBeInTheDocument()
    expect(screen.getByText('Léa Martin')).toBeInTheDocument()
    // Initiales dérivées du nom complet concaténé (Prénom + Nom).
    expect(screen.getByText('AB')).toBeInTheDocument()
    expect(screen.getByText('LM')).toBeInTheDocument()
    // En-tête : décompte autoritaire, pas « Complet » tant qu'il reste des places.
    expect(screen.getByText(/2 \/ 5/)).toBeInTheDocument()
    expect(screen.queryByText(/Complet/)).not.toBeInTheDocument()
  })

  it('affiche un état vide explicite quand le roster est null', () => {
    renderRoster(null)

    expect(screen.getByText(/Aucun inscrit pour l'instant/)).toBeInTheDocument()
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
    expect(screen.getByText(/0 \/ 5/)).toBeInTheDocument()
  })

  it('affiche un état vide quand le tableau est vide', () => {
    renderRoster([], { capacity: 3 })
    expect(screen.getByText(/Aucun inscrit pour l'instant/)).toBeInTheDocument()
  })

  it('rend un repli lisible pour un inscrit sans nom (jamais « null »)', () => {
    renderRoster([entry({ bookingId: 'b3', name: null })], { capacity: 3 })

    expect(screen.getByText('Sans nom renseigné')).toBeInTheDocument()
    expect(screen.getByText('—')).toBeInTheDocument()
    expect(screen.queryByText('null')).not.toBeInTheDocument()
  })

  it("signale l'état complet via le ratio et un libellé accessible", () => {
    renderRoster([entry({ bookingId: 'b1' }), entry({ bookingId: 'b2' }), entry({ bookingId: 'b3' })], { capacity: 3 })

    const ratio = screen.getByText(/3 \/ 3/)
    expect(ratio.getAttribute('aria-label')).toMatch(/complet/i)
  })

  it('rend le ratio en surcapacité (réservations > capacité)', () => {
    renderRoster([entry({ bookingId: 'b1' }), entry({ bookingId: 'b2' })], { currentBookings: 5, capacity: 3 })
    expect(screen.getByText(/5 \/ 3/)).toBeInTheDocument()
  })

  it('ne prétend pas « aucun inscrit » quand le décompte est non nul (divergence)', () => {
    renderRoster(null, { currentBookings: 3, capacity: 40 })

    expect(screen.getByText(/3 inscrit\(s\) — détail indisponible/)).toBeInTheDocument()
    expect(screen.queryByText(/Aucun inscrit/)).not.toBeInTheDocument()
  })

  it('signale une liste partielle quand des noms manquent', () => {
    renderRoster([entry({ bookingId: 'b1' }), entry({ bookingId: 'b2' })], { currentBookings: 5, capacity: 40 })

    expect(screen.getByText(/Liste partielle : 2\/5 nom\(s\) affiché\(s\)/)).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  describe('présence', () => {
    it("n'offre aucune action sur une réservation non comptable (créneau à venir, en cours, annulé)", () => {
      renderRoster([entry({ bookingId: 'b1', isAccountable: false })])

      expect(screen.queryByRole('button')).not.toBeInTheDocument()
    })

    it('propose « Marquer absent » sur une réservation comptable présente', async () => {
      const present = entry({ bookingId: 'b1', isAccountable: true })
      const { onSetAttendance } = renderRoster([present])

      await userEvent.click(screen.getByRole('button', { name: 'Marquer absent : Alice Bernard' }))

      expect(onSetAttendance).toHaveBeenCalledWith(present, true)
      expect(screen.queryByText('Absent')).not.toBeInTheDocument()
    })

    it("affiche « Absent », l'auteur et la date en infobulle, et propose de rétablir", async () => {
      const absent = entry({
        bookingId: 'b1',
        isAccountable: true,
        isAbsent: true,
        attendanceChangedAt: '2026-01-11T08:05:00Z', // 09h05 à Paris (CET)
        attendanceChangedBy: { id: 'admin-1', name: 'Bruno Martin' },
      })
      const { onSetAttendance } = renderRoster([absent])

      expect(screen.getByText('Absent')).toBeInTheDocument()
      // La phrase n'est plus écrite dans la ligne : seulement dans l'infobulle.
      expect(screen.queryByText('Marqué absent le 11 janv. 2026 à 09:05 par Bruno Martin')).not.toBeInTheDocument()
      await userEvent.click(
        screen.getByRole('button', { name: 'Marqué absent le 11 janv. 2026 à 09:05 par Bruno Martin' }),
      )
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Marqué absent le 11 janv. 2026 à 09:05 par Bruno Martin')

      await userEvent.click(screen.getByRole('button', { name: 'Rétablir la présence : Alice Bernard' }))
      expect(onSetAttendance).toHaveBeenCalledWith(absent, false)
    })

    it('nomme « un compte supprimé » quand le compte de l’auteur a disparu', () => {
      renderRoster([
        entry({
          bookingId: 'b1',
          isAccountable: true,
          isAbsent: true,
          attendanceChangedAt: '2026-01-11T08:05:00Z',
          attendanceChangedBy: null,
        }),
      ])

      expect(screen.getByRole('button', { name: 'Marqué absent le 11 janv. 2026 à 09:05 par un compte supprimé' })).toBeInTheDocument()
    })

    it('ne confond pas un auteur au nom vide avec un compte supprimé', () => {
      renderRoster([
        entry({
          bookingId: 'b1',
          isAccountable: true,
          isAbsent: true,
          attendanceChangedAt: '2026-01-11T08:05:00Z',
          attendanceChangedBy: { id: 'admin-3', name: ' ' },
        }),
      ])

      expect(screen.getByRole('button', { name: 'Marqué absent le 11 janv. 2026 à 09:05 par un compte sans nom' })).toBeInTheDocument()
    })

    it('garde la trace d’un rétablissement', () => {
      renderRoster([
        entry({
          bookingId: 'b1',
          isAccountable: true,
          attendanceChangedAt: '2026-01-12T17:30:00Z', // 18h30 à Paris (CET)
          attendanceChangedBy: { id: 'admin-2', name: 'Carole Admin' },
        }),
      ])

      expect(screen.queryByText('Absent')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Présence rétablie le 12 janv. 2026 à 18:30 par Carole Admin' })).toBeInTheDocument()
    })

    it('annonce la ligne en cours et désactive toutes les actions jusqu’à la réponse', () => {
      renderRoster(
        [entry({ bookingId: 'b1', isAccountable: true }), entry({ bookingId: 'b2', name: 'Léa Martin', isAccountable: true })],
        { pendingBookingId: 'b1' },
      )

      expect(screen.getByRole('button', { name: 'Enregistrement… : Alice Bernard' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Marquer absent : Léa Martin' })).toBeDisabled()
    })
  })
})
