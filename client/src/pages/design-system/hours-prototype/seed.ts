import { addOrgDays, orgToday, type OrgDay } from '@/lib/orgTime'
import { ADMIN_NAME, type Declaration, type ProtoState } from './model'

const TYPE_A = 'type-a'
const TYPE_B = 'type-b'

/**
 * Jeu de données fictif, dates relatives à aujourd'hui (jour de l'organisation) :
 * le passé et le futur se comportent comme en production. Avec un seul type,
 * tout passe dans « Heures » et aucune exception de créneau ne subsiste.
 */
export function createSeed(typeCount: 1 | 2): ProtoState {
  const today = orgToday()
  const d = (offset: number): OrgDay => addOrgDays(today, offset)
  const member = { kind: 'member' } as const
  const admin = { kind: 'admin', name: ADMIN_NAME } as const

  const decl = (
    seq: number,
    partial: Pick<
      Declaration,
      'memberId' | 'eventId' | 'typeId' | 'day' | 'start' | 'end' | 'comment'
    > &
      Partial<
        Pick<
          Declaration,
          'createdBy' | 'createdOn' | 'modifiedBy' | 'modifiedOn'
        >
      >,
  ): Declaration => ({
    id: `d${seq}`,
    createdBy: member,
    createdOn: partial.day,
    modifiedBy: null,
    modifiedOn: null,
    seq,
    ...partial,
  })

  const state: ProtoState = {
    types: [
      { id: TYPE_A, name: 'Lucratives', code: 'L', color: 'blue', isDefault: true },
      { id: TYPE_B, name: 'Associatives', code: 'A', color: 'amber', isDefault: false },
    ],
    members: [
      { id: 'm1', firstName: 'Marie', lastName: 'Dupont' },
      { id: 'm2', firstName: 'Paul', lastName: 'Martin' },
      { id: 'm3', firstName: 'Sophie', lastName: 'Bernard' },
      { id: 'm4', firstName: 'Lucas', lastName: 'Petit' },
      { id: 'm5', firstName: 'Camille', lastName: 'Roux' },
    ],
    events: [
      {
        id: 'e1',
        name: 'Marché de Noël',
        startsOn: d(14),
        endsOn: d(16),
        typeId: TYPE_A,
        invitedIds: ['m1', 'm2', 'm3'],
      },
      {
        id: 'e2',
        name: 'Réunion de la commission fête',
        startsOn: d(5),
        endsOn: d(5),
        typeId: TYPE_B,
        invitedIds: ['m1', 'm2', 'm5'],
      },
      {
        id: 'e3',
        name: "Kermesse d'automne",
        startsOn: d(-20),
        endsOn: d(-20),
        typeId: TYPE_A,
        invitedIds: ['m1', 'm2', 'm3', 'm4', 'm5'],
      },
      {
        id: 'e4',
        name: 'Ménage de la salle',
        startsOn: d(-8),
        endsOn: d(-8),
        typeId: TYPE_B,
        invitedIds: ['m1', 'm2', 'm3'],
      },
      {
        id: 'e5',
        name: 'Vente de gâteaux',
        startsOn: d(-3),
        endsOn: d(-3),
        typeId: TYPE_A,
        invitedIds: ['m1', 'm2', 'm3', 'm4'],
      },
      {
        id: 'e6',
        name: 'Semaine du jeu',
        startsOn: d(-1),
        endsOn: d(2),
        typeId: TYPE_B,
        invitedIds: ['m1', 'm2', 'm4', 'm5'],
      },
    ],
    slots: [
      {
        id: 's1',
        eventId: 'e3',
        day: d(-20),
        start: '14:00',
        end: '16:00',
        typeId: null,
        capacity: 3,
      },
      {
        id: 's2',
        eventId: 'e3',
        day: d(-20),
        start: '16:00',
        end: '19:00',
        typeId: null,
        capacity: 3,
      },
      {
        id: 's3',
        eventId: 'e4',
        day: d(-8),
        start: '18:00',
        end: '20:00',
        typeId: null,
        capacity: 3,
      },
      {
        id: 's4',
        eventId: 'e5',
        day: d(-3),
        start: '10:00',
        end: '12:00',
        typeId: null,
        capacity: 2,
      },
      {
        id: 's5',
        eventId: 'e5',
        day: d(-3),
        start: '14:00',
        end: '17:00',
        typeId: TYPE_B,
        capacity: 3,
      },
      {
        id: 's6',
        eventId: 'e6',
        day: d(-1),
        start: '09:00',
        end: '11:00',
        typeId: null,
        capacity: 3,
      },
      {
        id: 's7',
        eventId: 'e6',
        day: d(1),
        start: '14:00',
        end: '16:00',
        typeId: null,
        capacity: 3,
      },
      {
        id: 's8',
        eventId: 'e1',
        day: d(14),
        start: '10:00',
        end: '12:00',
        typeId: null,
        capacity: 3,
      },
      {
        id: 's9',
        eventId: 'e1',
        day: d(15),
        start: '14:00',
        end: '16:00',
        typeId: null,
        capacity: 3,
      },
      {
        id: 's10',
        eventId: 'e2',
        day: d(5),
        start: '20:00',
        end: '22:00',
        typeId: null,
        capacity: 5,
      },
    ],
    bookings: [
      ...['s1', 's2', 's3', 's5', 's6', 's7', 's8', 's10'].map((slotId) => ({
        slotId,
        memberId: 'm1',
        absent: false,
      })),
      { slotId: 's4', memberId: 'm1', absent: true },
      ...['s1', 's3', 's5', 's6', 's8', 's9'].map((slotId) => ({
        slotId,
        memberId: 'm2',
        absent: false,
      })),
      ...['s2', 's3', 's5'].map((slotId) => ({
        slotId,
        memberId: 'm3',
        absent: false,
      })),
      ...['s1', 's2', 's4'].map((slotId) => ({
        slotId,
        memberId: 'm4',
        absent: false,
      })),
    ].map((b, index) => ({ id: `b${index + 1}`, ...b })),
    declarations: [
      decl(1, {
        memberId: 'm1',
        eventId: 'e3',
        typeId: TYPE_A,
        day: d(-22),
        start: '17:00',
        end: '19:30',
        comment: 'Préparation des stands',
      }),
      decl(2, {
        memberId: 'm1',
        eventId: null,
        typeId: TYPE_B,
        day: d(-15),
        start: '14:00',
        end: '16:00',
        comment: 'Courses pour la buvette',
        modifiedBy: admin,
        modifiedOn: d(-12),
      }),
      decl(3, {
        memberId: 'm1',
        eventId: null,
        typeId: TYPE_B,
        day: d(-12),
        start: '22:00',
        end: '01:00',
        comment: 'Montage de la salle',
        createdBy: admin,
        createdOn: d(-10),
      }),
      decl(4, {
        memberId: 'm1',
        eventId: null,
        typeId: TYPE_B,
        day: d(-6),
        start: '18:00',
        end: '20:00',
        comment: 'Ménage du mardi',
      }),
      decl(5, {
        memberId: 'm1',
        eventId: 'e5',
        typeId: TYPE_A,
        day: d(-2),
        start: '18:30',
        end: '19:30',
        comment: 'Rangement',
      }),
      decl(6, {
        memberId: 'm1',
        eventId: null,
        typeId: TYPE_A,
        day: d(-1),
        start: '17:00',
        end: '18:00',
        comment: '',
      }),
      decl(7, {
        memberId: 'm2',
        eventId: 'e4',
        typeId: TYPE_B,
        day: d(-9),
        start: '09:00',
        end: '12:00',
        comment: 'Courses et préparation',
      }),
      decl(8, {
        memberId: 'm3',
        eventId: null,
        typeId: TYPE_A,
        day: d(-5),
        start: '19:00',
        end: '21:00',
        comment: 'Affiches',
      }),
      decl(9, {
        memberId: 'm5',
        eventId: null,
        typeId: TYPE_A,
        day: d(-7),
        start: '10:00',
        end: '13:00',
        comment: 'Inventaire du matériel',
      }),
      decl(10, {
        memberId: 'm5',
        eventId: 'e6',
        typeId: TYPE_B,
        day: d(-1),
        start: '12:00',
        end: '14:00',
        comment: '',
      }),
    ],
    exercises: [
      {
        id: 'x2627',
        name: 'Année scolaire 2026-2027',
        startsOn: '2026-09-01' as OrgDay,
        endsOn: '2027-08-31' as OrgDay,
        isReference: true,
      },
      {
        id: 'x2526',
        name: 'Année scolaire 2025-2026',
        startsOn: '2025-09-01' as OrgDay,
        endsOn: '2026-08-31' as OrgDay,
        isReference: false,
      },
    ],
    nextSeq: 11,
  }

  if (typeCount === 2) return state

  return {
    ...state,
    types: [{ id: TYPE_A, name: 'Heures', code: 'H', color: 'blue', isDefault: true }],
    events: state.events.map((e) => ({ ...e, typeId: TYPE_A })),
    slots: state.slots.map((s) => ({ ...s, typeId: null })),
    declarations: state.declarations.map((x) => ({ ...x, typeId: TYPE_A })),
  }
}
