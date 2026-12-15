import { describe, expect, it } from 'vitest'
import { apiErrorCode, apiErrorDetails, hasErrorCode } from '@/lib/apiErrorCode'

const conflict = { startTime: '2026-06-12T12:00:00Z', endTime: '2026-06-12T14:00:00Z', eventName: null, source: 'entry' }

describe('apiErrorCode / apiErrorDetails', () => {
  it('forme étiquetée : code et details lus dans l’objet error', () => {
    const err = { response: { status: 409, data: { error: { code: 'HOUR_ENTRY_OVERLAP', message: 'm', details: conflict } } } }

    expect(apiErrorCode(err)).toBe('HOUR_ENTRY_OVERLAP')
    expect(hasErrorCode(err, 'HOUR_ENTRY_OVERLAP')).toBe(true)
    expect(hasErrorCode(err, 'HOUR_ENTRY_NOT_FOUND')).toBe(false)
    expect(apiErrorDetails(err)).toEqual(conflict)
  })

  it('forme plate avec code frère : pas de code, pas de details', () => {
    const err = { response: { status: 404, data: { error: 'phrase', code: 'HOUR_ENTRY_NOT_FOUND', details: conflict } } }

    expect(apiErrorCode(err)).toBeUndefined()
    expect(hasErrorCode(err, 'HOUR_ENTRY_NOT_FOUND')).toBe(false)
    expect(apiErrorDetails(err)).toBeUndefined()
  })

  it('null, undefined, error: null : pas de code', () => {
    expect(apiErrorCode(null)).toBeUndefined()
    expect(apiErrorCode(undefined)).toBeUndefined()
    expect(apiErrorCode({ response: { data: { error: null } } })).toBeUndefined()
  })

  it('erreur sans réponse (réseau) : le code de transport axios n’est pas un code d’API', () => {
    const err = Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })

    expect(apiErrorCode(err)).toBeUndefined()
    expect(hasErrorCode(err, 'ERR_NETWORK')).toBe(false)
    expect(apiErrorDetails(err)).toBeUndefined()
  })
})
