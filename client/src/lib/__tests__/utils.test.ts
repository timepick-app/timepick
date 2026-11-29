import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildSlotsByDate,
  getAllDayExclusiveEnd,
  calculatePeriodRange,
  formatPeriodCompact,
  formatSlotDuration,
  formatSlotRange,
  formatSlotRangeCompact,
  formatTimeRangeFrench,
  isMultiDaySlot,
} from '../utils'
import { orgDayOf, setOrgTimezone } from '../orgTime'

// Process en America/New_York (vitest.config.ts), organisation posée en
// Europe/Paris (America/Toronto quand le test le dit) : aucun attendu ne peut
// passer grâce au fuseau du process. Instants en `Z` ; les commentaires
// donnent l'heure de Paris (CET = UTC+1 jusqu'au 29 mars 2026 01:00Z, puis
// CEST = UTC+2 jusqu'au 25 octobre 01:00Z) et de Toronto (EST = UTC−5, EDT =
// UTC−4 à partir du 8 mars 2026 07:00Z).
beforeEach(() => {
  setOrgTimezone('Europe/Paris')
})

describe('isMultiDaySlot', () => {
  it('retourne false pour un créneau le même jour de l’organisation', () => {
    // 15 mars 09h00 → 11h00 à Paris.
    expect(isMultiDaySlot('2026-03-15T08:00:00Z', '2026-03-15T10:00:00Z')).toBe(false)
  })

  it('retourne true pour 2 jours consécutifs', () => {
    // 15 mars 22h00 → 16 mars 01h00 à Paris.
    expect(isMultiDaySlot('2026-03-15T21:00:00Z', '2026-03-16T00:00:00Z')).toBe(true)
  })

  it('retourne true au passage de fin de mois (31 mars → 1 avril)', () => {
    // 31 mars 22h00 → 1er avril 02h00 à Paris.
    expect(isMultiDaySlot('2026-03-31T20:00:00Z', '2026-04-01T00:00:00Z')).toBe(true)
  })

  it('retourne true pour la plage DST de référence (29 → 31 mars)', () => {
    expect(isMultiDaySlot('2026-03-29T08:00:00Z', '2026-03-31T14:00:00Z')).toBe(true)
  })

  it('DST entrée : span qui traverse la bascule (28→29 mars) reste mono-jour malgré 2 jours UTC', () => {
    // Début 28 mars 23:30Z = 29 mars 00:30 CET ; fin 29 mars 02:30Z = 29 mars
    // 04:30 CEST : même jour (29). Une comparaison `.toISOString().slice(0,10)`
    // répondrait true à tort.
    expect(isMultiDaySlot('2026-03-28T23:30:00Z', '2026-03-29T02:30:00Z')).toBe(false)
  })

  it('DST sortie : span qui traverse la bascule (24→25 oct) reste mono-jour malgré 2 jours UTC', () => {
    // Début 24 oct 22:30Z = 25 oct 00:30 CEST ; fin 25 oct 03:30Z = 25 oct
    // 04:30 CET : même jour (25).
    expect(isMultiDaySlot('2026-10-24T22:30:00Z', '2026-10-25T03:30:00Z')).toBe(false)
  })

  it('piège UTC (hiver) : 23h30→00h30 traverse minuit à Paris mais PAS minuit UTC → true', () => {
    expect(isMultiDaySlot('2026-03-15T22:30:00Z', '2026-03-15T23:30:00Z')).toBe(true)
  })

  it('piège UTC (été) : 01h30→03h30 le même jour à Paris, à cheval sur minuit UTC → false', () => {
    expect(isMultiDaySlot('2026-06-14T23:30:00Z', '2026-06-15T01:30:00Z')).toBe(false)
  })

  it('suit le fuseau de l’organisation : le même créneau change de nature à Toronto', () => {
    // Paris : 15 mars 23h30 → 16 mars 00h30. Toronto : 15 mars 18h30 → 19h30.
    setOrgTimezone('America/Toronto')
    expect(isMultiDaySlot('2026-03-15T22:30:00Z', '2026-03-15T23:30:00Z')).toBe(false)
    // Toronto, 8 mars, jour du passage à l'heure d'été : 19h00 → 22h00 EDT,
    // jours UTC 8 ≠ 9.
    expect(isMultiDaySlot('2026-03-08T23:00:00Z', '2026-03-09T02:00:00Z')).toBe(false)
  })
})

describe('créneau qui finit à minuit (AD-7, story 28.5)', () => {
  // Paris, été (UTC+2). 20h → 00h : 18:00Z → 22:00Z ; 20h → 00h01 : → 22:01Z ;
  // 00h → 00h le lendemain : 10 juin 22:00Z → 11 juin 22:00Z.
  const evening = ['2026-06-11T18:00:00Z', '2026-06-11T22:00:00Z'] as const
  const pastMidnight = ['2026-06-11T18:00:00Z', '2026-06-11T22:01:00Z'] as const
  const fullDay = ['2026-06-10T22:00:00Z', '2026-06-11T22:00:00Z'] as const

  it('20h → 00h : un seul jour partout (plage, durée, barre, regroupement)', () => {
    expect(isMultiDaySlot(...evening)).toBe(false)
    expect(formatSlotRange(...evening)).toBe('20h00 → 00h00')
    expect(formatSlotRangeCompact(...evening)).toBe('20h00 → 00h00')
    expect(formatSlotDuration(...evening)).toBe('4h00')
    expect(getAllDayExclusiveEnd(...evening)).toBe('2026-06-12')
    expect([...buildSlotsByDate([{ startTime: evening[0], endTime: evening[1] }]).keys()]).toEqual(['2026-06-11'])
  })

  it('20h → 00h01 : deux jours', () => {
    expect(isMultiDaySlot(...pastMidnight)).toBe(true)
    expect(formatSlotDuration(...pastMidnight)).toBe('2 jours')
    expect(getAllDayExclusiveEnd(...pastMidnight)).toBe('2026-06-13')
    expect([...buildSlotsByDate([{ startTime: pastMidnight[0], endTime: pastMidnight[1] }]).keys()]).toEqual(['2026-06-11', '2026-06-12'])
  })

  it('00h → 00h le lendemain : un seul jour', () => {
    expect(isMultiDaySlot(...fullDay)).toBe(false)
    expect(formatSlotDuration(...fullDay)).toBe('24h00')
    expect([...buildSlotsByDate([{ startTime: fullDay[0], endTime: fullDay[1] }]).keys()]).toEqual(['2026-06-11'])
  })

  it('périodes : la fin à minuit pile n’ajoute pas le lendemain', () => {
    expect(calculatePeriodRange([{ startTime: evening[0], endTime: evening[1] }])?.formatted).toBe('11 juin 2026')
    expect(formatPeriodCompact(...evening)).toBe('11/06/26')
    // 10 juin 10h → 12 juin 00h : du 10 au 11.
    expect(calculatePeriodRange([{ startTime: '2026-06-10T08:00:00Z', endTime: '2026-06-11T22:00:00Z' }])?.formatted).toBe('Du 10 juin au 11 juin 2026')
    expect(formatPeriodCompact('2026-06-10T08:00:00Z', '2026-06-11T22:00:00Z')).toBe('10/06 – 11/06/26')
  })
})

describe('formatTimeRangeFrench', () => {
  it('formate la plage dans le fuseau de l’organisation, avec le remplissage', () => {
    expect(formatTimeRangeFrench('2026-06-11T20:00:00Z', '2026-06-11T21:00:00Z', 1, 3)).toBe('22h00 → 23h00 | 1/3')
    setOrgTimezone('America/Toronto')
    expect(formatTimeRangeFrench('2026-06-11T20:00:00Z', '2026-06-11T21:00:00Z')).toBe('16h00 → 17h00')
  })
})

describe('formatSlotRange', () => {
  it('même jour → format compact « HH\'h\'mm → HH\'h\'mm »', () => {
    expect(formatSlotRange('2026-03-15T08:00:00Z', '2026-03-15T10:00:00Z')).toBe('09h00 → 11h00')
  })

  it('multi-jours → format long « du <jour d MMM HHhmm> au … »', () => {
    expect(formatSlotRange('2026-03-15T08:00:00Z', '2026-03-17T16:00:00Z')).toBe(
      'du dim. 15 mars 09h00 au mar. 17 mars 17h00'
    )
  })

  it('multi-jours au bord de mois (31 mars → 1 avril)', () => {
    expect(formatSlotRange('2026-03-31T20:00:00Z', '2026-04-01T04:00:00Z')).toBe(
      'du mar. 31 mars 22h00 au mer. 1 avr. 06h00'
    )
  })

  it('un créneau qui change de jour à Paris reste dans la journée à Toronto', () => {
    // Paris : 11 juin 23h00 → 12 juin 01h00. Toronto : 11 juin 17h00 → 19h00.
    expect(formatSlotRange('2026-06-11T21:00:00Z', '2026-06-11T23:00:00Z')).toBe(
      'du jeu. 11 juin 23h00 au ven. 12 juin 01h00'
    )
    setOrgTimezone('America/Toronto')
    expect(formatSlotRange('2026-06-11T21:00:00Z', '2026-06-11T23:00:00Z')).toBe('17h00 → 19h00')
  })
})

describe('formatSlotRangeCompact', () => {
  it('même jour → identique à formatSlotRange (« HH\'h\'mm → HH\'h\'mm »)', () => {
    expect(formatSlotRangeCompact('2026-03-15T08:00:00Z', '2026-03-15T10:00:00Z')).toBe('09h00 → 11h00')
  })

  it('multi-jours → forme compacte sans jour de semaine ni « du … au », flèche « → »', () => {
    expect(formatSlotRangeCompact('2026-03-15T08:00:00Z', '2026-03-17T16:00:00Z')).toBe(
      '15 mars 09h00 → 17 mars 17h00'
    )
  })

  it('multi-jours au bord de mois (31 mars → 1 avril)', () => {
    expect(formatSlotRangeCompact('2026-03-31T20:00:00Z', '2026-04-01T04:00:00Z')).toBe(
      '31 mars 22h00 → 1 avr. 06h00'
    )
  })

  it('suit le fuseau de l’organisation (Toronto)', () => {
    setOrgTimezone('America/Toronto')
    expect(formatSlotRangeCompact('2026-06-11T21:00:00Z', '2026-06-12T23:00:00Z')).toBe(
      '11 juin 17h00 → 12 juin 19h00'
    )
  })
})

describe('formatSlotDuration', () => {
  it('même jour → durée horaire compacte (réutilise formatDurationFrench)', () => {
    expect(formatSlotDuration('2026-03-15T08:00:00Z', '2026-03-15T10:30:00Z')).toBe('2h30')
  })

  it('multi-jours → « N jours » (jours civils inclusifs)', () => {
    expect(formatSlotDuration('2026-03-15T08:00:00Z', '2026-03-17T16:00:00Z')).toBe('3 jours')
  })

  it('multi-jours 2 jours consécutifs → « 2 jours », mais une durée à Toronto', () => {
    // Paris : 15 mars 22h00 → 16 mars 01h00. Toronto : 15 mars 17h00 → 20h00.
    expect(formatSlotDuration('2026-03-15T21:00:00Z', '2026-03-16T00:00:00Z')).toBe('2 jours')
    setOrgTimezone('America/Toronto')
    expect(formatSlotDuration('2026-03-15T21:00:00Z', '2026-03-16T00:00:00Z')).toBe('3h00')
  })

  it('compte les jours civils à travers le passage à l’heure d’été', () => {
    // 28 mars 10h00 CET → 30 mars 16h00 CEST.
    expect(formatSlotDuration('2026-03-28T09:00:00Z', '2026-03-30T14:00:00Z')).toBe('3 jours')
  })
})

describe('buildSlotsByDate', () => {
  type TestSlot = { id: string; startTime: string; endTime: string }
  const slot = (id: string, startTime: string, endTime: string): TestSlot => ({ id, startTime, endTime })

  it('mono-jour → exactement un bucket (FR12)', () => {
    // 11 juin 09h00 → 17h00 à Paris.
    const s = slot('a', '2026-06-11T07:00:00Z', '2026-06-11T15:00:00Z')
    const map = buildSlotsByDate([s])
    expect([...map.keys()]).toEqual(['2026-06-11'])
    expect(map.get('2026-06-11')).toEqual([s])
  })

  it('multi-jours 11→13 juin → un bucket par jour couvert, milieu inclus (FR10)', () => {
    const s = slot('a', '2026-06-11T07:00:00Z', '2026-06-13T15:00:00Z')
    const map = buildSlotsByDate([s])
    expect([...map.keys()].sort()).toEqual(['2026-06-11', '2026-06-12', '2026-06-13'])
    expect(map.get('2026-06-12')).toEqual([s])
  })

  it('multi-jours 2 jours consécutifs → 2 buckets', () => {
    // 11 juin 22h00 → 12 juin 01h00 à Paris.
    const s = slot('a', '2026-06-11T20:00:00Z', '2026-06-11T23:00:00Z')
    const map = buildSlotsByDate([s])
    expect([...map.keys()].sort()).toEqual(['2026-06-11', '2026-06-12'])
  })

  it('partage la MÊME référence de slot entre les buckets (pas de copie)', () => {
    const s = slot('a', '2026-06-11T07:00:00Z', '2026-06-13T15:00:00Z')
    const map = buildSlotsByDate([s])
    expect(map.get('2026-06-11')?.[0]).toBe(s)
    expect(map.get('2026-06-12')?.[0]).toBe(s)
    expect(map.get('2026-06-13')?.[0]).toBe(s)
  })

  it('conserve l\'ordre intra-jour (ordre d\'entrée des slots)', () => {
    const a = slot('a', '2026-06-11T07:00:00Z', '2026-06-11T08:00:00Z')
    const b = slot('b', '2026-06-10T20:00:00Z', '2026-06-11T10:00:00Z') // multi-jours couvrant aussi le 11
    const map = buildSlotsByDate([a, b])
    expect(map.get('2026-06-11')).toEqual([a, b])
  })

  it('bord de mois (31 mars → 1 avril) → buckets corrects', () => {
    const s = slot('a', '2026-03-31T20:00:00Z', '2026-04-01T04:00:00Z')
    const map = buildSlotsByDate([s])
    expect([...map.keys()].sort()).toEqual(['2026-03-31', '2026-04-01'])
  })

  it('découpe par jours civils à travers la bascule DST (28→30 mars)', () => {
    // 29 mars 2026 = jour court (02h→03h) ; l'énumération reste 28/29/30.
    const s = slot('a', '2026-03-28T09:00:00Z', '2026-03-30T14:00:00Z')
    const map = buildSlotsByDate([s])
    expect([...map.keys()].sort()).toEqual(['2026-03-28', '2026-03-29', '2026-03-30'])
  })

  it('énumère les jours de l’organisation et non UTC sur un span à cheval sur minuit UTC (NFR1)', () => {
    // Paris : 12 juin 01h00 → 13 juin 03h00 (2 buckets ; en UTC : 11/12/13).
    // Toronto : 11 juin 19h00 → 12 juin 21h00.
    const s = slot('a', '2026-06-11T23:00:00Z', '2026-06-13T01:00:00Z')
    expect([...buildSlotsByDate([s]).keys()].sort()).toEqual(['2026-06-12', '2026-06-13'])
    setOrgTimezone('America/Toronto')
    expect([...buildSlotsByDate([s]).keys()].sort()).toEqual(['2026-06-11', '2026-06-12'])
  })

  it('fin à minuit pile → jour de fin (0 s occupée) exclu, aligné sur la barre', () => {
    // 12 juin 20h00 → 13 juin 00h00 à Paris : occupe le 12, 0 s le 13.
    const s = slot('a', '2026-06-12T18:00:00Z', '2026-06-12T22:00:00Z')
    const map = buildSlotsByDate([s])
    expect([...map.keys()].sort()).toEqual(['2026-06-12'])
  })

  it('plein-jour 00:00→00:00 lendemain → exactement le jour couvert (1 bucket), deux à Toronto', () => {
    // Paris : 11 juin 00h00 → 12 juin 00h00. Toronto : 10 juin 18h00 → 11 juin 18h00.
    const s = slot('a', '2026-06-10T22:00:00Z', '2026-06-11T22:00:00Z')
    expect([...buildSlotsByDate([s]).keys()].sort()).toEqual(['2026-06-11'])
    setOrgTimezone('America/Toronto')
    expect([...buildSlotsByDate([s]).keys()].sort()).toEqual(['2026-06-10', '2026-06-11'])
  })
})

describe('calculatePeriodRange', () => {
  it('AC1 — créneau multi-jours : endDate dérive de max(endTime)', () => {
    // 17 juin 22h → 18 juin 04h à Paris : un seul créneau à cheval sur deux jours.
    // endDate doit valoir le 18 (max(endTime)) et NON le 17 (max(startTime)).
    const result = calculatePeriodRange([
      { startTime: '2026-06-17T20:00:00Z', endTime: '2026-06-18T02:00:00Z' },
    ])
    expect(result).not.toBeNull()
    expect(orgDayOf(result!.endDate)).toBe('2026-06-18')
    expect(result!.formatted).toContain('18 juin') // la date de fin réelle apparaît
  })

  it('AC1 — régression du bug : le même slot ne tronque PLUS à la date de début', () => {
    const result = calculatePeriodRange([
      { startTime: '2026-06-17T20:00:00Z', endTime: '2026-06-18T02:00:00Z' },
    ])
    expect(result).not.toBeNull()
    expect(result!.formatted).not.toBe('17 juin 2026') // verrouille la non-troncature (bug d'origine)
    expect(result!.formatted).toBe('Du 17 juin au 18 juin 2026') // valeur exacte attendue
  })

  it('le même créneau tient dans une journée à Toronto (16h → 22h)', () => {
    setOrgTimezone('America/Toronto')
    const result = calculatePeriodRange([
      { startTime: '2026-06-17T20:00:00Z', endTime: '2026-06-18T02:00:00Z' },
    ])
    expect(result!.formatted).toBe('17 juin 2026')
  })

  it('AC2 — créneau même jour : format jour-unique inchangé', () => {
    const result = calculatePeriodRange([
      { startTime: '2026-03-15T08:00:00Z', endTime: '2026-03-15T10:00:00Z' },
    ])
    expect(result).not.toBeNull()
    expect(result!.formatted).toBe('15 mars 2026')
    expect(orgDayOf(result!.startDate)).toBe(orgDayOf(result!.endDate)) // pas de « Du … au … »
  })

  it('tableau vide → null', () => {
    expect(calculatePeriodRange([])).toBeNull()
  })

  it('multi-jours à cheval sur deux mois → format multi-mois', () => {
    const result = calculatePeriodRange([
      { startTime: '2026-03-31T20:00:00Z', endTime: '2026-04-01T04:00:00Z' },
    ])
    expect(result).not.toBeNull()
    expect(orgDayOf(result!.endDate)).toBe('2026-04-01')
    expect(result!.formatted).toBe('Du 31 mars au 1 avril 2026') // branche mois-différents, année présente
  })

  it('plusieurs créneaux : startDate=min(startTime), endDate=max(endTime)', () => {
    const result = calculatePeriodRange([
      { startTime: '2026-03-15T08:00:00Z', endTime: '2026-03-15T10:00:00Z' },
      { startTime: '2026-03-17T08:00:00Z', endTime: '2026-03-17T10:00:00Z' },
    ])
    expect(result).not.toBeNull()
    expect(orgDayOf(result!.startDate)).toBe('2026-03-15')
    expect(orgDayOf(result!.endDate)).toBe('2026-03-17')
    expect(result!.formatted).toBe('Du 15 mars au 17 mars 2026')
  })
})

describe('formatPeriodCompact', () => {
  it('même jour, même année, années différentes', () => {
    expect(formatPeriodCompact('2026-04-02T08:00:00Z', '2026-04-02T16:00:00Z')).toBe('02/04/26')
    expect(formatPeriodCompact('2026-03-08T08:00:00Z', '2026-03-21T16:00:00Z')).toBe('08/03 – 21/03/26')
    expect(formatPeriodCompact(null, '2026-03-21T16:00:00Z')).toBe('—')
  })

  it('l’année se lit dans le fuseau de l’organisation (31 décembre au soir à Toronto)', () => {
    // Début : 1er janvier 2027 00h30 à Paris, 31 décembre 2026 18h30 à Toronto.
    expect(formatPeriodCompact('2026-12-31T23:30:00Z', '2027-01-05T12:00:00Z')).toBe('01/01 – 05/01/27')
    setOrgTimezone('America/Toronto')
    expect(formatPeriodCompact('2026-12-31T23:30:00Z', '2027-01-05T12:00:00Z')).toBe('31/12/26 – 05/01/27')
  })
})
