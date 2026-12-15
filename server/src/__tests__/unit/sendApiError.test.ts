import type { Response } from 'express'
import { z } from 'zod'
import { sendApiError } from '../../errors/sendApiError'
import { HttpError } from '../../errors/HttpError'
import { NotFoundError } from '../../errors/NotFoundError'

function mockRes() {
  return {
    json: jest.fn().mockReturnThis(),
    status: jest.fn().mockReturnThis(),
  } as unknown as Response & { status: jest.Mock; json: jest.Mock }
}

const OPTIONS = { log: 'Test', fallback: 'Erreur de repli' }

describe('sendApiError', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => jest.restoreAllMocks())

  it('ZodError ⇒ 400 VALIDATION_ERROR avec le message de formatZodError', () => {
    const parsed = z.object({ name: z.string().min(1, 'Le nom est requis') }).safeParse({ name: '' })
    const res = mockRes()

    sendApiError(res, parsed.error, OPTIONS)

    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith({ error: { code: 'VALIDATION_ERROR', message: 'Le nom est requis' } })
    expect(console.error).not.toHaveBeenCalled()
  })

  it('HttpError sans details ⇒ son statut, son code, son message, aucune clé details', () => {
    const res = mockRes()

    sendApiError(res, new NotFoundError('Introuvable', 'HOUR_ENTRY_NOT_FOUND'), OPTIONS)

    expect(res.status).toHaveBeenCalledWith(404)
    const body = res.json.mock.calls[0][0]
    expect(body).toEqual({ error: { code: 'HOUR_ENTRY_NOT_FOUND', message: 'Introuvable' } })
    expect('details' in body.error).toBe(false)
  })

  it('HttpError avec details ⇒ details dans l’objet error', () => {
    const res = mockRes()
    const details = { startTime: '2026-01-01T10:00:00Z', endTime: '2026-01-01T11:00:00Z', eventName: null, source: 'entry' }

    sendApiError(res, new HttpError(409, 'Chevauchement', 'HOUR_ENTRY_OVERLAP', details), OPTIONS)

    expect(res.status).toHaveBeenCalledWith(409)
    expect(res.json).toHaveBeenCalledWith({
      error: { code: 'HOUR_ENTRY_OVERLAP', message: 'Chevauchement', details },
    })
  })

  it('erreur inconnue ⇒ 500 INTERNAL_ERROR + repli, message d’origine journalisé mais jamais renvoyé', () => {
    const res = mockRes()
    const original = new Error('password=secret at db.ts:42')

    sendApiError(res, original, OPTIONS)

    expect(res.status).toHaveBeenCalledWith(500)
    expect(res.json).toHaveBeenCalledWith({ error: { code: 'INTERNAL_ERROR', message: 'Erreur de repli' } })
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain('secret')
    expect(console.error).toHaveBeenCalledWith('[Test]', 'Erreur de repli', original)
  })
})
