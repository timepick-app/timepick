import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'

import type { SmtpSettings } from '../../db/settings.db'

// ---------------------------------------------------------------------------
// Mocks — must be declared BEFORE importing the module under test
// ---------------------------------------------------------------------------

const mockGetSmtpSettings = jest.fn<() => Promise<SmtpSettings>>()
jest.mock('../../db/settings.db', () => ({
  getSmtpSettings: mockGetSmtpSettings
}))

const mockGetOrganizationName = jest.fn<() => Promise<string>>().mockResolvedValue('')
jest.mock('../../services/organization.service', () => ({
  getOrganizationName: mockGetOrganizationName
}))

const mockVerify = jest.fn<() => Promise<void>>().mockResolvedValue(undefined)
const mockSendMail = jest.fn<() => Promise<{ messageId: string }>>().mockResolvedValue({ messageId: 'test-msg-id' })
const mockClose = jest.fn()
const mockCreateTransport = jest.fn().mockReturnValue({
  sendMail: mockSendMail,
  verify: mockVerify,
  close: mockClose
})
jest.mock('nodemailer', () => ({
  createTransport: mockCreateTransport
}))

import {
  createSmtpTransport,
  getTransporter,
  invalidateTransportCache,
  getFromAddress,
  sendAdminMagicLinkEmail,
  getEmailTransportSource,
  describeSmtpError,
  checkSmtpConnection
} from '../../services/email.service'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const DB_SETTINGS_FULL: SmtpSettings = {
  smtpHost: 'smtp.example.org',
  smtpPort: '465',
  smtpSecure: true,
  smtpUser: 'user@example.com',
  smtpPassword: 'secret',
  smtpFromName: 'TimePick',
  smtpFromEmail: 'noreply@example.com'
}

const DB_SETTINGS_EMPTY: SmtpSettings = {
  smtpHost: '',
  smtpPort: '',
  smtpSecure: false,
  smtpUser: '',
  smtpPassword: '',
  smtpFromName: 'TimePick',
  smtpFromEmail: ''
}

describe('email transport factory', () => {
  const originalEnv = { ...process.env } as Record<string, string | undefined>

  beforeEach(() => {
    jest.clearAllMocks()
    invalidateTransportCache()
  })

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  // -----------------------------------------------------------------------
  // T6: Transport factory cascade (AC1)
  // -----------------------------------------------------------------------

  describe('createSmtpTransport — cascade resolution (AC1)', () => {
    it('T6.1: uses DB config when available', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)

      await getTransporter()

      expect(mockCreateTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          host: 'smtp.example.org',
          port: 465,
          secure: true,
        })
      )
      expect(getEmailTransportSource()).toBe('db')
    })

    it('T6.2: falls back to .env SMTP_* when DB is empty', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_EMPTY)
      process.env.SMTP_HOST = 'smtp.example.com'
      process.env.SMTP_PORT = '587'
      process.env.SMTP_SECURE = 'false'
      process.env.SMTP_USER = 'envuser@test.com'
      process.env.SMTP_PASSWORD = 'envpass'

      await getTransporter()

      expect(mockCreateTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          host: 'smtp.example.com',
          port: 587,
          secure: false,
          auth: { user: 'envuser@test.com', pass: 'envpass' }
        })
      )
      expect(getEmailTransportSource()).toBe('env')
    })

    it('T6.3: falls back to Mailpit when both DB and .env are empty', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_EMPTY)
      delete process.env.SMTP_HOST
      delete process.env.EMAIL_FROM

      await getTransporter()

      expect(mockCreateTransport).toHaveBeenCalledWith({
        host: '127.0.0.1',
        port: 1025,
        secure: false,
        ignoreTLS: true
      })
      expect(getEmailTransportSource()).toBe('fallback')
    })

    it('falls back to Mailpit when getSmtpSettings throws and no env SMTP config', async () => {
      mockGetSmtpSettings.mockRejectedValue(new Error('DB down'))
      delete process.env.SMTP_HOST

      await getTransporter()

      expect(mockCreateTransport).toHaveBeenCalledWith({
        host: '127.0.0.1',
        port: 1025,
        secure: false,
        ignoreTLS: true
      })
    })
  })

  // -----------------------------------------------------------------------
  // T6: SSL/TLS configuration (AC2)
  // -----------------------------------------------------------------------

  describe('createSmtpTransport — SSL/TLS (AC2)', () => {
    it('T6.4: uses secure: true (SSL/TLS direct) when smtpSecure=true', async () => {
      mockGetSmtpSettings.mockResolvedValue({ ...DB_SETTINGS_FULL, smtpSecure: true })

      await getTransporter()

      expect(mockCreateTransport).toHaveBeenCalledWith(
        expect.objectContaining({ secure: true })
      )
    })

    it('T6.5: uses secure: false (STARTTLS) when smtpSecure=false', async () => {
      mockGetSmtpSettings.mockResolvedValue({
        ...DB_SETTINGS_FULL,
        smtpSecure: false,
        smtpPort: '587',
      })

      await getTransporter()

      expect(mockCreateTransport).toHaveBeenCalledWith(
        expect.objectContaining({ secure: false })
      )
    })
  })

  // -----------------------------------------------------------------------
  // T6: SMTP Authentication (AC3)
  // -----------------------------------------------------------------------

  describe('createSmtpTransport — auth (AC3)', () => {
    it('T6.6: includes auth object when smtp_user is set', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)

      await getTransporter()

      expect(mockCreateTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          auth: { user: 'user@example.com', pass: 'secret' }
        })
      )
    })

    it('T6.7: no auth property when smtp_user is empty', async () => {
      mockGetSmtpSettings.mockResolvedValue({
        ...DB_SETTINGS_FULL,
        smtpUser: '',
        smtpPassword: '',
      })

      await getTransporter()

      const call = mockCreateTransport.mock.calls[0][0] as Record<string, unknown>
      expect('auth' in call).toBe(false)
    })
  })

  // -----------------------------------------------------------------------
  // Direct createSmtpTransport call (H4)
  // -----------------------------------------------------------------------

  describe('createSmtpTransport — direct call', () => {
    it('returns a transporter without caching', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      invalidateTransportCache()

      const transport = await createSmtpTransport()
      expect(transport).toBeDefined()
      expect(mockCreateTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          host: 'smtp.example.org',
          port: 465,
          secure: true,
        })
      )
    })

    it('falls back to port 587 when smtpPort is empty', async () => {
      mockGetSmtpSettings.mockResolvedValue({
        ...DB_SETTINGS_FULL,
        smtpPort: '',
      })
      invalidateTransportCache()

      await createSmtpTransport()

      expect(mockCreateTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          port: 587,
        })
      )
    })
  })

  // -----------------------------------------------------------------------
  // T7: Cache invalidation (AC4)
  // -----------------------------------------------------------------------

  describe('transport cache (AC4)', () => {
    it('T7.1: returns same transporter when cache is warm', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      // First call creates and caches transporter
      await getTransporter()

      // Clear mock to track new calls
      mockCreateTransport.mockClear()

      // Second call should return cached transporter — no new createTransport call
      await getTransporter()

      expect(mockCreateTransport).not.toHaveBeenCalled()
    })

    it('T7.2: creates new transporter after invalidation', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      // First call — creates transporter
      await getTransporter()

      // Invalidate cache
      invalidateTransportCache()

      // Second call — should create new transporter
      mockGetSmtpSettings.mockResolvedValue({
        ...DB_SETTINGS_FULL,
        smtpHost: 'new.smtp.server',
      })
      await getTransporter()

      expect(mockCreateTransport).toHaveBeenCalledTimes(2)
    })

    it('T7.3: closes old transporter on invalidation', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      await getTransporter()

      invalidateTransportCache()

      expect(mockClose).toHaveBeenCalled()
    })
  })

  // Sonde de délivrabilité : elle construit un transport quand le cache est
  // froid, s'en sert pour un seul verify(), et doit le refermer. Les branches
  // db/env de buildTransport() posent `pool: true` — sans cette fermeture,
  // chaque appel (isEmailDeliverable du wizard, /health admin) laisse fuir un
  // pool de sockets et ses timers.
  describe('checkSmtpConnection — fermeture du transport de sonde', () => {
    it('ferme le transport qu\'elle a construit elle-même (cache froid)', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      invalidateTransportCache()
      mockClose.mockClear()

      await checkSmtpConnection(1_000)

      expect(mockClose).toHaveBeenCalledTimes(1)
    })

    it('ne ferme JAMAIS le transport partagé mis en cache (cache chaud)', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      invalidateTransportCache()
      // Réchauffe le cache : getTransporter() mémorise le transport.
      await getTransporter()
      mockClose.mockClear()

      await checkSmtpConnection(1_000)

      // Le fermer casserait tous les envois suivants du même transport.
      expect(mockClose).not.toHaveBeenCalled()
    })
  })

  // -----------------------------------------------------------------------
  // T8: Configurable sender address (AC6)
  // -----------------------------------------------------------------------

  describe('getFromAddress (AC6)', () => {
    it('T8.1: uses DB settings for from address', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)

      const from = await getFromAddress()
      expect(from).toBe('"TimePick" <noreply@example.com>')
    })

    it('T8.2: falls back to .env SMTP_FROM_* when DB empty', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_EMPTY)
      process.env.SMTP_FROM_EMAIL = 'env-from@test.com'
      process.env.SMTP_FROM_NAME = 'Env TimePick'
      delete process.env.EMAIL_FROM

      const from = await getFromAddress()
      expect(from).toBe('"Env TimePick" <env-from@test.com>')
    })

    it('T8.3: falls back to .env EMAIL_FROM when SMTP_FROM_* not set', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_EMPTY)
      delete process.env.SMTP_FROM_EMAIL
      delete process.env.SMTP_FROM_NAME
      process.env.EMAIL_FROM = '"Legacy" <legacy@test.com>'

      const from = await getFromAddress()
      expect(from).toBe('"Legacy" <legacy@test.com>')
    })

    it('returns default when all sources empty', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_EMPTY)
      delete process.env.SMTP_FROM_EMAIL
      delete process.env.SMTP_FROM_NAME
      delete process.env.EMAIL_FROM

      const from = await getFromAddress()
      expect(from).toBe('"TimePick" <noreply@example.com>')
    })

    it("suit le nom de l'organisation quand le nom d'expéditeur est vide, renommage compris", async () => {
      mockGetSmtpSettings.mockResolvedValue({ ...DB_SETTINGS_FULL, smtpFromName: '', smtpFromEmail: 'custom@test.com' })
      mockGetOrganizationName.mockResolvedValueOnce('Chorale').mockResolvedValueOnce('Chorale du Marais')

      expect(await getFromAddress()).toBe('"Chorale" <custom@test.com>')
      expect(await getFromAddress()).toBe('"Chorale du Marais" <custom@test.com>')
    })

    it('uses default name "TimePick" when smtp_from_name is empty', async () => {
      mockGetSmtpSettings.mockResolvedValue({
        ...DB_SETTINGS_FULL,
        smtpFromName: '',
        smtpFromEmail: 'custom@test.com',
      })

      const from = await getFromAddress()
      expect(from).toBe('"TimePick" <custom@test.com>')
    })

    it('falls back gracefully when getSmtpSettings throws', async () => {
      mockGetSmtpSettings.mockRejectedValue(new Error('DB down'))
      delete process.env.SMTP_FROM_EMAIL
      process.env.EMAIL_FROM = '"Fallback" <fallback@test.com>'

      const from = await getFromAddress()
      expect(from).toBe('"Fallback" <fallback@test.com>')
    })

    it("une lecture en échec ne fausse que l'e-mail en cours", async () => {
      delete process.env.SMTP_FROM_EMAIL
      delete process.env.EMAIL_FROM
      mockGetSmtpSettings
        .mockRejectedValueOnce(new Error('DB down'))
        .mockResolvedValue({ ...DB_SETTINGS_FULL, smtpFromEmail: 'contact@chorale.test' })

      expect(await getFromAddress()).toBe('"TimePick" <noreply@example.com>')
      expect(await getFromAddress()).toBe('"TimePick" <contact@chorale.test>')
    })

    it('escapes double quotes in from name', async () => {
      mockGetSmtpSettings.mockResolvedValue({
        ...DB_SETTINGS_FULL,
        smtpFromName: 'TimePick "Pro"',
        smtpFromEmail: 'test@example.com',
      })

      const from = await getFromAddress()
      expect(from).toBe('"TimePick \\"Pro\\"" <test@example.com>')
    })
  })

  // -----------------------------------------------------------------------
  // getTransporter — verify + cache (health awareness)
  // -----------------------------------------------------------------------

  describe('getTransporter — verify + cache', () => {
    it('calls verify() on first use and caches result', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      const t = await getTransporter()
      expect(t).not.toBeNull()
      expect(mockVerify).toHaveBeenCalledTimes(1)
    })

    it('returns null when verify() fails', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      mockVerify.mockRejectedValueOnce(new Error('ECONNREFUSED'))
      const t = await getTransporter()
      expect(t).toBeNull()
    })

    it('returns cached transporter on second call without re-verifying', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      await getTransporter()
      await getTransporter()
      expect(mockVerify).toHaveBeenCalledTimes(1)
    })

    it('rebuilds after invalidation', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      await getTransporter()
      invalidateTransportCache()
      await getTransporter()
      expect(mockCreateTransport).toHaveBeenCalledTimes(2)
    })
  })

  // -----------------------------------------------------------------------
  // sendMailWithFallback — retry on connection errors
  // -----------------------------------------------------------------------

  describe('sendMailWithFallback — retry logic', () => {
    it('returns true on first-try success', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      mockSendMail.mockResolvedValueOnce({ messageId: 'ok' })
      const result = await sendAdminMagicLinkEmail('a@b.com', 'http://link', 1440, undefined, true)
      expect(result).toBe(true)
    })

    it('retries once on ECONNECTION and succeeds', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      const econnErr = Object.assign(new Error('conn'), { code: 'ECONNECTION' })
      mockSendMail
        .mockRejectedValueOnce(econnErr)
        .mockResolvedValueOnce({ messageId: 'ok' })
      const result = await sendAdminMagicLinkEmail('a@b.com', 'http://link', 1440, undefined, true)
      expect(result).toBe(true)
    })

    it('returns false on EAUTH (no retry)', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      const eauthErr = Object.assign(new Error('auth'), { code: 'EAUTH' })
      mockSendMail.mockRejectedValueOnce(eauthErr)
      const result = await sendAdminMagicLinkEmail('a@b.com', 'http://link', 1440, undefined, true)
      expect(result).toBe(false)
    })
  })

  // -----------------------------------------------------------------------
  // sendXxx — null transporter handling
  // -----------------------------------------------------------------------

  describe('sendXxx — null transporter handling', () => {
    it('returns false without throwing when getTransporter() returns null', async () => {
      mockGetSmtpSettings.mockResolvedValue(DB_SETTINGS_FULL)
      mockVerify.mockRejectedValue(new Error('conn fail'))
      const result = await sendAdminMagicLinkEmail('a@b.com', 'http://link', 1440, undefined, true)
      expect(result).toBe(false)
      mockVerify.mockResolvedValue(undefined)
    })
  })

  // -----------------------------------------------------------------------
  // describeSmtpError — mapping code nodemailer → message français
  // -----------------------------------------------------------------------

  describe('describeSmtpError', () => {
    it('mappe ECONNREFUSED en refus de connexion, code en suffixe', () => {
      const err = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1026'), { code: 'ECONNREFUSED' })
      const message = describeSmtpError(err)
      expect(message).toContain('Connexion refusée')
      expect(message).toContain('ECONNREFUSED')
    })

    it('mappe ETIMEDOUT en délai dépassé, distinct du refus de connexion', () => {
      const err = Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' })
      const message = describeSmtpError(err)
      expect(message).toContain("Délai d'attente dépassé")
      expect(message).not.toContain('Connexion refusée')
      expect(message).toContain('ETIMEDOUT')
    })

    it('mappe EAUTH en authentification refusée', () => {
      const err = Object.assign(new Error('Invalid login: 535 Authentication failed'), { code: 'EAUTH' })
      const message = describeSmtpError(err)
      expect(message).toContain('Authentification refusée')
      expect(message).toContain('EAUTH')
    })

    it('mappe ENOTFOUND en hôte introuvable (DNS)', () => {
      const err = Object.assign(new Error('getaddrinfo ENOTFOUND smtp.invalid'), { code: 'ENOTFOUND' })
      const message = describeSmtpError(err)
      expect(message).toContain('introuvable')
      expect(message).toContain('ENOTFOUND')
    })

    it('mappe EAI_AGAIN en hôte introuvable (DNS)', () => {
      const err = Object.assign(new Error('getaddrinfo EAI_AGAIN smtp.invalid'), { code: 'EAI_AGAIN' })
      const message = describeSmtpError(err)
      expect(message).toContain('introuvable')
      expect(message).toContain('EAI_AGAIN')
    })

    it('mappe ESOCKET (TLS) en échec de connexion sécurisée', () => {
      const err = Object.assign(new Error('self signed certificate'), { code: 'ESOCKET' })
      const message = describeSmtpError(err)
      expect(message).toContain('sécurisée')
      expect(message).toContain('ESOCKET')
    })

    it('détecte une erreur TLS par sous-chaîne quand code est absent', () => {
      const err = new Error('unable to verify the first certificate: DEPTH_ZERO_SELF_SIGNED_CERT')
      const message = describeSmtpError(err)
      expect(message).toContain('sécurisée')
    })

    it('mappe EENVELOPE en adresse refusée', () => {
      const err = Object.assign(new Error('Mail command failed'), { code: 'EENVELOPE' })
      const message = describeSmtpError(err)
      expect(message).toContain('refusée par le serveur')
      expect(message).toContain('EENVELOPE')
    })

    it('conserve le message brut pour un code inconnu, sans avaler l\'information', () => {
      const err = Object.assign(new Error('Something weird happened'), { code: 'EWEIRD' })
      const message = describeSmtpError(err)
      expect(message).toContain('Something weird happened')
      expect(message).toContain('EWEIRD')
    })

    it('conserve le message brut tel quel sans code ni correspondance connue', () => {
      const err = new Error('Something totally unclassified')
      const message = describeSmtpError(err)
      expect(message).toBe('Something totally unclassified')
    })
  })
})
