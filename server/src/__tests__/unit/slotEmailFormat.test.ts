import { describe, it, expect, beforeEach, afterEach } from '@jest/globals'
import { formatSlotEmailDate, formatSlotEmailTime } from '../../utils/slotEmailFormat'
import {
  DEFAULT_ORG_TIMEZONE,
  formatOrgDateTime,
  formatOrgLongDateTime,
  formatOrgTime,
  getOrgTimezone,
  orgTodayIso,
  orgSlotLastInstant,
  setOrgTimezone,
  utcOffsetOf,
} from '../../utils/orgTimezone'

/**
 * Dates et heures affichées par le serveur (e-mails, exports CSV, noms de
 * fichiers) : toujours dans le fuseau de l'organisation (Europe/Paris), jamais
 * dans celui du process.
 *
 * Le process de test tourne en America/New_York (`jest.config.js`) : un
 * formatage qui retomberait sur le fuseau du process (date-fns `format`,
 * `getHours`…) produirait des heures décalées de 6 h et ferait échouer les
 * assertions. Les instants sont écrits en UTC (`Z`).
 */
describe('fuseau du process de test', () => {
  it('diffère de celui de l’organisation (sinon cette suite ne prouve rien)', () => {
    expect(new Date('2026-06-11T08:00:00Z').getHours()).toBe(4)
  })
})

describe('formatSlotEmailDate / formatSlotEmailTime — heure de l’organisation', () => {
  it('été (UTC+2) : 08:00Z–10:00Z s’affiche 10h00 → 12h00, le 11/06/2026', () => {
    const start = new Date('2026-06-11T08:00:00Z')
    const end = new Date('2026-06-11T10:00:00Z')
    expect(formatSlotEmailDate(start, end)).toBe('11/06/2026')
    expect(formatSlotEmailTime(start, end)).toBe('10h00 → 12h00')
  })

  it('hiver (UTC+1) : 09:05Z s’affiche 10h05', () => {
    const start = new Date('2026-12-01T09:05:00Z')
    const end = new Date('2026-12-01T11:00:00Z')
    expect(formatSlotEmailTime(start, end)).toBe('10h05 → 12h00')
  })

  it('créneau 23h → 1h heure de Paris : multi-jours, même si le process le voit sur un seul jour', () => {
    // New York : 17h → 19h le 11/06, un seul jour local du process.
    const start = new Date('2026-06-11T21:00:00Z')
    const end = new Date('2026-06-11T23:00:00Z')
    expect(formatSlotEmailDate(start, end)).toBe('du 11/06/2026 au 12/06/2026')
    expect(formatSlotEmailTime(start, end)).toBe('23h00 → 01h00')
  })

  it('créneau en journée à Paris, à cheval sur minuit pour le process : mono-jour', () => {
    // New York : 22h le 11/06 → 02h le 12/06 ; Paris : 04h → 08h le 12/06.
    const start = new Date('2026-06-12T02:00:00Z')
    const end = new Date('2026-06-12T06:00:00Z')
    expect(formatSlotEmailDate(start, end)).toBe('12/06/2026')
  })

  it('plusieurs jours : plage de dates complète', () => {
    const start = new Date('2026-06-11T07:00:00Z')
    const end = new Date('2026-06-13T15:30:00Z')
    expect(formatSlotEmailDate(start, end)).toBe('du 11/06/2026 au 13/06/2026')
    expect(formatSlotEmailTime(start, end)).toBe('09h00 → 17h30')
  })

  // AD-7 (story 28.5) : le jour de fin est celui de `end − 1 ms`.
  it.each([
    ['20h → 00h : un seul jour', '2026-06-11T18:00:00Z', '2026-06-11T22:00:00Z', '11/06/2026', '20h00 → 00h00'],
    ['20h → 00h01 : deux jours', '2026-06-11T18:00:00Z', '2026-06-11T22:01:00Z', 'du 11/06/2026 au 12/06/2026', '20h00 → 00h01'],
    ['00h → 00h le lendemain : un seul jour', '2026-06-10T22:00:00Z', '2026-06-11T22:00:00Z', '11/06/2026', '00h00 → 00h00'],
    ['10h → 00h le surlendemain : « au » = dernier jour occupé', '2026-06-11T08:00:00Z', '2026-06-12T22:00:00Z', 'du 11/06/2026 au 12/06/2026', '10h00 → 00h00'],
  ])('minuit, %s', (_label, start, end, date, time) => {
    expect(formatSlotEmailDate(new Date(start), new Date(end))).toBe(date)
    expect(formatSlotEmailTime(new Date(start), new Date(end))).toBe(time)
  })

  it('orgSlotLastInstant : max(start, end − 1 ms), durée nulle comprise', () => {
    const start = new Date('2026-06-11T18:00:00Z')
    expect(orgSlotLastInstant(start, new Date('2026-06-11T22:00:00Z')).toISOString()).toBe('2026-06-11T21:59:59.999Z')
    expect(orgSlotLastInstant(start, start).toISOString()).toBe('2026-06-11T18:00:00.000Z')
  })

  it('passage à l’heure d’été (29/03/2026) : 01h30 → 05h30 heure de Paris', () => {
    // 00:30Z = 01:30 CET ; 03:30Z = 05:30 CEST (l’heure 02h–03h n’existe pas).
    const start = new Date('2026-03-29T00:30:00Z')
    const end = new Date('2026-03-29T03:30:00Z')
    expect(formatSlotEmailDate(start, end)).toBe('29/03/2026')
    expect(formatSlotEmailTime(start, end)).toBe('01h30 → 05h30')
  })

  it('retour à l’heure d’hiver (25/10/2026) : 01h30 → 04h30 heure de Paris', () => {
    // 23:30Z le 24 = 01:30 CEST ; 03:30Z = 04:30 CET.
    const start = new Date('2026-10-24T23:30:00Z')
    const end = new Date('2026-10-25T03:30:00Z')
    expect(formatSlotEmailDate(start, end)).toBe('25/10/2026')
    expect(formatSlotEmailTime(start, end)).toBe('01h30 → 04h30')
  })
})

describe('formats des expirations, exports et noms de fichiers', () => {
  it('expiration d’un lien : « 31 décembre 2026 à 19h00 »', () => {
    expect(formatOrgLongDateTime(new Date('2026-12-31T18:00:00Z'))).toBe('31 décembre 2026 à 19h00')
  })

  it('premier du mois sans zéro initial : « 1 juin 2026 à 09h05 »', () => {
    expect(formatOrgLongDateTime(new Date('2026-06-01T07:05:00Z'))).toBe('1 juin 2026 à 09h05')
  })

  it('export CSV : `JJ/MM/AAAA HH:MM` et `HH:MM`, minuit noté 00:00', () => {
    expect(formatOrgDateTime(new Date('2026-08-31T21:30:00Z'))).toBe('31/08/2026 23:30')
    expect(formatOrgTime(new Date('2026-08-31T22:00:00Z'))).toBe('00:00')
  })

  it('jour courant de l’organisation : déjà le lendemain à Paris', () => {
    // 22:30Z le 11/06 = 00:30 le 12/06 à Paris, 18:30 le 11/06 à New York.
    expect(orgTodayIso(new Date('2026-06-11T22:30:00Z'))).toBe('2026-06-12')
  })
})

describe('fuseau réglé (story 28.1) — America/Toronto', () => {
  // Instants en UTC. Toronto : UTC−5 l'hiver, UTC−4 l'été ; heure d'été le
  // 08/03/2026 à 02h00 (02h–03h n'existe pas), retour le 01/11/2026 à 02h00
  // (01h–02h vécue deux fois). Les attendus diffèrent tous de ceux de Paris.
  beforeEach(() => setOrgTimezone('America/Toronto'))
  afterEach(() => setOrgTimezone(DEFAULT_ORG_TIMEZONE))

  it('e-mail en été : 14:00Z–16:00Z s’affiche 10h00 → 12h00, le 11/06/2026', () => {
    const start = new Date('2026-06-11T14:00:00Z')
    const end = new Date('2026-06-11T16:00:00Z')
    expect(formatSlotEmailDate(start, end)).toBe('11/06/2026')
    expect(formatSlotEmailTime(start, end)).toBe('10h00 → 12h00')
  })

  it('e-mail du soir : 19h → 21h à Toronto reste le 11/06, quand Paris le range au 12/06', () => {
    const start = new Date('2026-06-11T23:00:00Z')
    const end = new Date('2026-06-12T01:00:00Z')
    expect(formatSlotEmailDate(start, end)).toBe('11/06/2026')
    expect(formatSlotEmailTime(start, end)).toBe('19h00 → 21h00')
  })

  it('passage à l’heure d’été (08/03/2026) : 01h30 → 04h30', () => {
    const start = new Date('2026-03-08T06:30:00Z')
    const end = new Date('2026-03-08T08:30:00Z')
    expect(formatSlotEmailDate(start, end)).toBe('08/03/2026')
    expect(formatSlotEmailTime(start, end)).toBe('01h30 → 04h30')
  })

  it('retour à l’heure d’hiver (01/11/2026) : l’heure double s’affiche deux fois 01h30', () => {
    const start = new Date('2026-11-01T05:30:00Z')
    const end = new Date('2026-11-01T06:30:00Z')
    expect(formatSlotEmailDate(start, end)).toBe('01/11/2026')
    expect(formatSlotEmailTime(start, end)).toBe('01h30 → 01h30')
  })

  it('expiration, export et jour courant dans le fuseau réglé', () => {
    expect(formatOrgLongDateTime(new Date('2026-12-31T23:30:00Z'))).toBe('31 décembre 2026 à 18h30')
    expect(formatOrgDateTime(new Date('2026-08-31T21:30:00Z'))).toBe('31/08/2026 17:30')
    expect(formatOrgTime(new Date('2026-11-01T06:30:00Z'))).toBe('01:30')
    // 03:30Z le 12/06 = 23:30 le 11/06 à Toronto, 05:30 le 12/06 à Paris.
    expect(orgTodayIso(new Date('2026-06-12T03:30:00Z'))).toBe('2026-06-11')
  })
})

describe('cache du fuseau', () => {
  afterEach(() => setOrgTimezone(DEFAULT_ORG_TIMEZONE))

  it('vaut Europe/Paris tant que rien n’est réglé (FR81)', () => {
    expect(getOrgTimezone()).toBe('Europe/Paris')
  })

  it.each(["Europe/Paris'; --", 'Mars/Olympus', 'Europe/Paris '])('refuse %j et garde le fuseau courant', (timezone) => {
    setOrgTimezone('America/Toronto')
    expect(() => setOrgTimezone(timezone)).toThrow()
    expect(getOrgTimezone()).toBe('America/Toronto')
  })

  it('décalage UTC courant d’un fuseau : ±HH:MM, demi-heures comprises', () => {
    expect(utcOffsetOf('UTC', new Date('2026-01-15T12:00:00Z'))).toBe('+00:00')
    expect(utcOffsetOf('Europe/Paris', new Date('2026-07-15T12:00:00Z'))).toBe('+02:00')
    expect(utcOffsetOf('America/St_Johns', new Date('2026-01-15T12:00:00Z'))).toBe('-03:30')
  })
})
