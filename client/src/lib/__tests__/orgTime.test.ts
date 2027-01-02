import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fr } from 'date-fns/locale'
import {
  addOrgYears,
  addOrgDays,
  formatOrgDay,
  formatOrgInstant,
  getOrgTimezone,
  orgDayOf,
  orgDayOfMarker,
  orgDayPickerDate,
  orgDayTimeOf,
  orgInstantOf,
  orgSlotDays,
  orgDaysBetween,
  orgHoursMention,
  prefillOrgTimezone,
  orgToday,
  orgWallNow,
  orgWallOf,
  setOrgTimezone,
  type OrgDay,
} from '../orgTime'

const day = (value: string) => value as OrgDay

// Process en America/New_York (vitest.config.ts) : chaque attendu diffère de ce
// que donnerait le fuseau du navigateur.

describe('orgTime — fuseau non posé', () => {
  it('getOrgTimezone lève une erreur au lieu de retomber sur un défaut', async () => {
    // Import dynamique délibéré : il faut une instance neuve du module, dont le
    // singleton n'a jamais été posé (l'instance statique l'est par les tests suivants).
    vi.resetModules()
    const fresh = await import('../orgTime')
    expect(() => fresh.getOrgTimezone()).toThrow(/avant d'avoir été chargé/)
    expect(() => fresh.orgDayOf('2026-01-15T12:00:00Z')).toThrow(/avant d'avoir été chargé/)
  })
})

describe('orgTime', () => {
  beforeEach(() => {
    setOrgTimezone('Europe/Paris')
  })

  it('setOrgTimezone refuse un identifiant inconnu et garde le fuseau courant', () => {
    expect(() => setOrgTimezone('Mars/Olympus')).toThrow(RangeError)
    expect(getOrgTimezone()).toBe('Europe/Paris')
  })

  it('formate un instant dans le fuseau de l’organisation', () => {
    // 2026-01-15T23:30Z = 16 janvier 00h30 à Paris, 15 janvier 18h30 à New York.
    expect(formatOrgInstant('2026-01-15T23:30:00Z', "EEEE d MMMM yyyy 'à' HH'h'mm", { locale: fr }))
      .toBe('vendredi 16 janvier 2026 à 00h30')
    setOrgTimezone('America/Toronto')
    expect(formatOrgInstant(new Date('2026-01-15T23:30:00Z'), "d MMMM HH'h'mm", { locale: fr }))
      .toBe('15 janvier 18h30')
  })

  it.each([
    ['2026-02-01T12:00:00Z', 'd MMMM yyyy', '1er février 2026'],
    ['2026-02-01T12:00:00Z', 'eee d MMM HH:mm', 'dim. 1er févr. 13:00'],
    ['2026-02-02T12:00:00Z', 'd MMMM yyyy', '2 février 2026'],
    ['2026-02-11T12:00:00Z', 'd MMM', '11 févr.'],
    ['2026-02-01T12:00:00Z', 'dd/MM/yyyy', '01/02/2026'],
  ])('écrit « 1er » le premier du mois seulement : %s, %s', (instant, pattern, expected) => {
    expect(formatOrgInstant(instant, pattern, { locale: fr })).toBe(expected)
  })

  it('rattache un instant au jour civil de l’organisation, qui change avec le fuseau', () => {
    const instant = '2026-01-15T23:30:00Z'
    expect(orgDayOf(instant)).toBe('2026-01-16')
    setOrgTimezone('America/Toronto')
    expect(orgDayOf(instant)).toBe('2026-01-15')
    setOrgTimezone('Asia/Tokyo')
    expect(orgDayOf(Date.parse('2026-01-15T14:59:59Z'))).toBe('2026-01-15')
    expect(orgDayOf(Date.parse('2026-01-15T15:00:00Z'))).toBe('2026-01-16')
  })

  it('donne l’heure murale sans décalage, y compris autour d’un changement d’heure', () => {
    // Paris passe à l'heure d'été le 29 mars 2026 à 01:00Z (02:00 → 03:00).
    expect(orgWallOf('2026-03-29T00:59:59Z')).toBe('2026-03-29T01:59:59')
    expect(orgWallOf('2026-03-29T01:00:00Z')).toBe('2026-03-29T03:00:00')
    // Retour à l'heure d'hiver le 25 octobre 2026 : 02:30 existe deux fois.
    expect(orgWallOf('2026-10-25T00:30:00Z')).toBe('2026-10-25T02:30:00')
    expect(orgWallOf('2026-10-25T01:30:00Z')).toBe('2026-10-25T02:30:00')
    setOrgTimezone('UTC')
    expect(orgWallOf('2026-07-01T08:15:00.000Z')).toBe('2026-07-01T08:15:00')
  })

  describe('orgWallNow', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-07-01T02:00:00Z'))
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('donne l’heure murale courante de l’organisation, pas celle du navigateur', () => {
      // New York : 30 juin 22h00 ; Paris : 1er juillet 04h00.
      expect(orgWallNow()).toBe('2026-07-01T04:00:00')
      setOrgTimezone('America/Toronto')
      expect(orgWallNow()).toBe('2026-06-30T22:00:00')
    })
  })

  describe('instant refusé', () => {
    it('lève sur une chaîne sans décalage au lieu de la lire dans le fuseau du navigateur', () => {
      expect(() => formatOrgInstant('2026-06-11T20:00:00', 'HH:mm')).toThrow(/sans décalage/)
      expect(() => orgDayOf('2026-06-11T20:00')).toThrow(/sans décalage/)
      expect(() => orgWallOf('2026-06-11')).toThrow(/sans décalage/)
      // `±hhmm` sans deux-points : hors norme ECMAScript, lecture dépendante du moteur.
      expect(() => orgWallOf('2026-06-11T20:00+0200')).toThrow(/sans décalage/)
    })

    it('accepte Z, ±hh:mm, une Date et un horodatage', () => {
      expect(orgWallOf('2026-06-11T18:00:00.000Z')).toBe('2026-06-11T20:00:00')
      expect(orgWallOf('2026-06-11T14:00:00-04:00')).toBe('2026-06-11T20:00:00')
      expect(orgWallOf(new Date('2026-06-11T18:00:00Z'))).toBe('2026-06-11T20:00:00')
      expect(orgWallOf(Date.parse('2026-06-11T18:00:00Z'))).toBe('2026-06-11T20:00:00')
    })

    it('refuse un OrgDay ou un OrgWall à la compilation', () => {
      const day = orgDayOf('2026-06-11T18:00:00Z')
      const wall = orgWallOf('2026-06-11T18:00:00Z')
      // @ts-expect-error un jour civil n'est pas un instant
      expect(() => orgDayOf(day)).toThrow(/sans décalage/)
      // @ts-expect-error une heure murale n'est pas un instant
      expect(() => formatOrgInstant(wall, 'HH:mm')).toThrow(/sans décalage/)
    })
  })

  describe('jours civils', () => {
    it('formate un OrgDay sans dépendre du fuseau du navigateur ni de celui de l’organisation', () => {
      const day = orgDayOf('2026-01-15T23:30:00Z') // 16 janvier à Paris
      expect(formatOrgDay(day, 'EEEE d MMMM yyyy', { locale: fr })).toBe('vendredi 16 janvier 2026')
      setOrgTimezone('Pacific/Kiritimati')
      expect(formatOrgDay(day, 'eee d MMM', { locale: fr })).toBe('ven. 16 janv.')
    })

    it('compte les jours civils entre deux OrgDay, changement d’heure compris', () => {
      const day = (iso: string) => orgDayOf(iso)
      expect(orgDaysBetween(day('2026-03-28T10:00:00Z'), day('2026-03-30T10:00:00Z'))).toBe(2)
      expect(orgDaysBetween(day('2026-10-26T10:00:00Z'), day('2026-10-24T10:00:00Z'))).toBe(-2)
    })

    it('décale un OrgDay à travers un changement d’heure, une fin de mois et d’année', () => {
      const day = orgDayOf('2026-03-28T10:00:00Z')
      expect(addOrgDays(day, 2)).toBe('2026-03-30')
      expect(addOrgDays(day, 4)).toBe('2026-04-01')
      expect(addOrgDays(day, -28)).toBe('2026-02-28')
      expect(addOrgDays(orgDayOf('2026-12-31T10:00:00Z'), 1)).toBe('2027-01-01')
    })
  })

  describe('marqueurs FullCalendar (AD-5)', () => {
    it('lit le jour d’un marqueur Date par ses composantes UTC, pas dans le fuseau du navigateur', () => {
      // Minuit du 23 juin en composantes UTC : le 22 au soir à New York (process).
      expect(orgDayOfMarker(new Date(Date.UTC(2026, 5, 23)))).toBe('2026-06-23')
      expect(orgDayOfMarker(new Date(Date.UTC(2026, 5, 23, 23, 30)))).toBe('2026-06-23')
      // Indépendant du fuseau de l’organisation : le marqueur porte déjà son heure murale.
      setOrgTimezone('Pacific/Kiritimati')
      expect(orgDayOfMarker(new Date(Date.UTC(2026, 5, 23)))).toBe('2026-06-23')
    })

    it('lit le jour de `dateStr` / `data-date`, grilles jour et horaire', () => {
      expect(orgDayOfMarker('2026-06-23')).toBe('2026-06-23')
      expect(orgDayOfMarker('2026-06-23T09:30:00')).toBe('2026-06-23')
      expect(orgDayOfMarker('2026-06-23T09:30')).toBe('2026-06-23')
    })

    it('refuse une chaîne qui n’est pas un marqueur, instant à décalage compris', () => {
      expect(() => orgDayOfMarker('2026-06-23T09:30:00Z')).toThrow(/marqueur FullCalendar invalide/)
      expect(() => orgDayOfMarker('2026-06-23T09:30:00+02:00')).toThrow(/marqueur FullCalendar invalide/)
      expect(() => orgDayOfMarker('23/06/2026')).toThrow(/marqueur FullCalendar invalide/)
    })
  })

  describe('orgSlotDays (AD-7)', () => {
    it.each([
      ['20h → 00h : un seul jour', '2026-06-11T18:00:00Z', '2026-06-11T22:00:00Z', '2026-06-11', '2026-06-11'],
      ['20h → 00h01 : deux jours', '2026-06-11T18:00:00Z', '2026-06-11T22:01:00Z', '2026-06-11', '2026-06-12'],
      ['00h → 00h le lendemain : un seul jour', '2026-06-10T22:00:00Z', '2026-06-11T22:00:00Z', '2026-06-11', '2026-06-11'],
      ['durée nulle à minuit : jour de début', '2026-06-10T22:00:00Z', '2026-06-10T22:00:00Z', '2026-06-11', '2026-06-11'],
    ])('%s (Paris)', (_label, start, end, first, last) => {
      expect(orgSlotDays(start, end)).toEqual({ first, last })
    })

    it('suit le fuseau de l’organisation : minuit de Toronto, pas celui de Paris', () => {
      // 04:00Z le 12 juin = 00h00 à Toronto (06h00 à Paris).
      setOrgTimezone('America/Toronto')
      expect(orgSlotDays('2026-06-12T00:00:00Z', '2026-06-12T04:00:00Z')).toEqual({ first: '2026-06-11', last: '2026-06-11' })
      setOrgTimezone('Europe/Paris')
      expect(orgSlotDays('2026-06-12T00:00:00Z', '2026-06-12T04:00:00Z')).toEqual({ first: '2026-06-12', last: '2026-06-12' })
    })
  })

  describe('orgInstantOf (AD-6)', () => {
    it('convertit une heure ordinaire en instant Z, dans le fuseau de l’organisation et non du process', () => {
      // Process en America/New_York, six heures de moins que Paris en hiver.
      expect(orgInstantOf(day('2026-02-01'), '14:00')).toEqual({ ok: true, instant: '2026-02-01T13:00:00.000Z' })
      setOrgTimezone('America/Toronto')
      expect(orgInstantOf(day('2026-02-01'), '14:00')).toEqual({ ok: true, instant: '2026-02-01T19:00:00.000Z' })
    })

    it('change de jour UTC sous un fuseau négatif (Toronto, 23h30 → 04h30Z le lendemain)', () => {
      setOrgTimezone('America/Toronto')
      expect(orgInstantOf(day('2026-02-01'), '23:30')).toEqual({ ok: true, instant: '2026-02-02T04:30:00.000Z' })
      expect(orgDayTimeOf('2026-02-02T04:30:00.000Z')).toEqual({ day: '2026-02-01', time: '23:30' })
      expect(orgDayOf(orgDayPickerDate(day('2026-02-01')))).toBe('2026-02-01')
    })

    it('refuse une heure inexistante avec le message du formulaire (Paris, 29/03/2026 02h30)', () => {
      expect(orgInstantOf(day('2026-03-29'), '02:30')).toEqual({
        ok: false,
        reason: 'nonexistent',
        message: "02:30 n'existe pas le 29/03/2026 (changement d'heure)",
      })
      // Les bornes du trou restent valides : 01h59 en hiver, 03h00 en été.
      expect(orgInstantOf(day('2026-03-29'), '01:59')).toEqual({ ok: true, instant: '2026-03-29T00:59:00.000Z' })
      expect(orgInstantOf(day('2026-03-29'), '03:00')).toEqual({ ok: true, instant: '2026-03-29T01:00:00.000Z' })
    })

    it('refuse aussi l’heure inexistante du printemps austral (Sydney, 04/10/2026 02h30)', () => {
      setOrgTimezone('Australia/Sydney')
      expect(orgInstantOf(day('2026-10-04'), '02:30')).toMatchObject({
        ok: false,
        message: "02:30 n'existe pas le 04/10/2026 (changement d'heure)",
      })
    })

    it.each([
      // 02h30 en heure d'été (+02:00) précède 02h30 en heure d'hiver (+01:00).
      ['Europe/Paris', '2026-10-25', '2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z'],
      // 02h30 en heure d'été (+11:00) précède 02h30 en heure normale (+10:00).
      ['Australia/Sydney', '2026-04-05', '2026-04-04T15:30:00.000Z', '2026-04-04T16:30:00.000Z'],
    ])('retient le plus tôt des deux instants d’une heure double (%s, %s 02h30)', (zone, saisie, earliest, latest) => {
      setOrgTimezone(zone)
      const result = orgInstantOf(day(saisie), '02:30')
      expect(result).toEqual({ ok: true, instant: earliest })
      // Les deux instants s'affichent bien 02h30 : l'heure est réellement double.
      expect(formatOrgInstant(earliest, 'HH:mm')).toBe('02:30')
      expect(formatOrgInstant(latest, 'HH:mm')).toBe('02:30')
    })

    it('se relit par orgDayTimeOf (aller-retour d’un formulaire)', () => {
      const result = orgInstantOf(day('2026-06-11'), '23:30')
      if (!result.ok) throw new Error('heure valide attendue')
      expect(orgDayTimeOf(result.instant)).toEqual({ day: '2026-06-11', time: '23:30' })
    })

    it.each([
      ['2026-02-30', '10:00'],
      ['2026-2-1', '10:00'],
      ['2026-02-01', '24:00'],
      ['2026-02-01', '9:00'],
      ['2026-02-01', ''],
    ])('lève sur une saisie mal formée (%s %s)', (d, t) => {
      expect(() => orgInstantOf(day(d), t)).toThrow(RangeError)
    })
  })

  describe('jour courant et pont DayPicker', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('orgToday donne le jour de l’organisation, pas celui du process', () => {
      // 23h30 le 11 juin à New York = 05h30 le 12 juin à Paris.
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-06-12T03:30:00Z'))
      expect(orgToday()).toBe('2026-06-12')
    })

    it('orgDayPickerDate désigne midi du jour dans le fuseau de l’organisation', () => {
      expect(orgDayPickerDate(day('2026-03-29')).toISOString()).toBe('2026-03-29T10:00:00.000Z')
      expect(orgDayOf(orgDayPickerDate(day('2026-10-25')))).toBe('2026-10-25')
    })
  })

  describe('mention « heures de … » (FR86, AD-9)', () => {
    // 15 janvier 2026 : Paris en UTC+1, six mois plus tard (17 juillet) en UTC+2.
    const winter = Date.parse('2026-01-15T12:00:00Z')
    const summer = Date.parse('2026-07-15T12:00:00Z')

    it('rien quand les décalages coïncident maintenant et dans six mois', () => {
      expect(orgHoursMention(winter, 'Europe/Paris')).toBeNull()
      // Autre nom, mêmes règles : la comparaison porte sur les décalages.
      expect(orgHoursMention(winter, 'Europe/Berlin')).toBeNull()
      setOrgTimezone('America/Toronto')
      expect(orgHoursMention(summer, 'America/New_York')).toBeNull()
    })

    it('mention quand les décalages diffèrent maintenant', () => {
      expect(orgHoursMention(winter, 'America/New_York')).toBe('Paris')
    })

    it('mention quand le fuseau du navigateur est illisible', () => {
      expect(orgHoursMention(winter, 'Etc/Unknown')).toBe('Paris')
    })

    it('mention quand les décalages ne diffèrent que dans six mois', () => {
      // Lagos reste en UTC+1 toute l'année : égal à Paris en janvier, pas en juillet.
      expect(orgHoursMention(winter, 'Africa/Lagos')).toBe('Paris')
      setOrgTimezone('Africa/Lagos')
      expect(orgHoursMention(winter, 'Europe/Paris')).toBe('Lagos')
    })

    it('lit le fuseau du navigateur par défaut (process en America/New_York)', () => {
      expect(orgHoursMention(winter)).toBe('Paris')
      setOrgTimezone('America/Toronto')
      expect(orgHoursMention(winter)).toBeNull()
    })

    it.each([
      ['America/Toronto', 'Toronto'],
      ['America/New_York', 'New York'],
      ['America/Argentina/Buenos_Aires', 'Buenos Aires'],
      ['Asia/Kolkata', 'Kolkata'],
      ['UTC', 'UTC'],
      ['Etc/UTC', 'UTC'],
      ['Etc/GMT+5', 'UTC\u22125'],
      ['Etc/GMT-14', 'UTC+14'],
    ])('libellé de %s : « %s »', (zone, label) => {
      setOrgTimezone(zone)
      // Navigateur à Kiritimati (UTC+14) : différent de tous sauf Etc/GMT-14.
      const browser = zone === 'Etc/GMT-14' ? 'Europe/Paris' : 'Pacific/Kiritimati'
      expect(orgHoursMention(winter, browser)).toBe(label)
    })
  })
})

describe('addOrgYears (plancher de 10 ans des heures déclarées)', () => {
  it('recule du même jour civil ; un 29 février devient le 28', () => {
    expect(addOrgYears('2026-06-20' as OrgDay, -10)).toBe('2016-06-20')
    expect(addOrgYears('2028-02-29' as OrgDay, -10)).toBe('2018-02-28')
    expect(addOrgYears('2028-02-29' as OrgDay, -12)).toBe('2016-02-29')
  })
})

describe('pré-remplissage du fuseau (FR80, AD-2)', () => {
  // La liste admise porte les noms IANA actuels.
  const allowed = [{ id: 'Europe/Paris' }, { id: 'Asia/Kolkata' }]

  it.each([
    ['Asia/Kolkata', 'Asia/Kolkata'], // Firefox, Safari : nom IANA actuel
    ['Asia/Calcutta', 'Asia/Kolkata'], // Chrome : ancien nom ICU
    ['America/New_York', 'Europe/Paris'], // hors liste
  ])('appareil en %s : %s', (browser, expected) => {
    expect(prefillOrgTimezone(allowed, browser)).toBe(expected)
  })
})
