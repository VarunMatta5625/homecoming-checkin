import { describe, expect, it } from 'vitest'
import { authFailure, whoamiOutcome } from './authError.ts'

describe('authFailure', () => {
  it('a switched-off or deleted account is "removed"', () => {
    expect(authFailure({ message: 'Your account is switched off or removed', code: '42501' })).toBe('removed')
  })
  it('a role that is too low is not "removed"', () => {
    expect(authFailure({ message: 'not authorised', code: '42501' })).toBe('expired')
  })
  it('a missing or expired sign-in is "expired"', () => {
    expect(authFailure({ message: 'permission denied for function push_batch', code: '42501' })).toBe('expired')
    expect(authFailure({ message: 'JWT expired', code: 'PGRST301' })).toBe('expired')
    expect(authFailure({ message: 'Unauthorized', status: 401 })).toBe('expired')
    expect(authFailure({ message: 'Forbidden', status: 403 })).toBe('expired')
  })
  it('anything else says nothing about who the person is', () => {
    expect(authFailure({ message: 'Mobile needs 10 digits', code: 'P0001' })).toBeNull()
    expect(authFailure({ message: 'Failed to fetch' })).toBeNull()
  })
})

describe('whoamiOutcome', () => {
  it('a campus that cannot read the token is "refused", never "not on the list"', () => {
    expect(whoamiOutcome({ message: 'No suitable key or wrong key type', code: 'PGRST301' })).toBe('refused')
    expect(whoamiOutcome({ message: 'JWT expired', code: 'PGRST301' })).toBe('refused')
    expect(whoamiOutcome({ message: 'Anonymous access is disabled', code: 'PGRST302' })).toBe('refused')
    expect(whoamiOutcome({ message: 'Unauthorized', status: 401 })).toBe('refused')
    expect(whoamiOutcome({ message: 'Could not find the function public.whoami', code: 'PGRST202' })).toBe('refused')
  })
  it('no answer at all is "down"', () => {
    expect(whoamiOutcome({ message: 'TypeError: Failed to fetch' })).toBe('down')
    expect(whoamiOutcome({ message: 'Bad gateway', status: 502 })).toBe('down')
    expect(whoamiOutcome({ message: 'timeout of 8000ms exceeded', code: 'x' })).toBe('down')
  })
  it('anything else is just "no"', () => {
    expect(whoamiOutcome({ message: 'something odd', code: 'P0001' })).toBe('no')
  })
})
