import { afterEach, describe, expect, it, vi } from 'vitest'
import { newId, newPassCode, newQrToken, normalizeCode, parseQr, qrPayload } from './ids.ts'

afterEach(() => vi.unstubAllGlobals())

const P = 'GH26'

describe('normalizeCode', () => {
  it('turns what a volunteer types into the printed form', () => {
    for (const t of ['gh26-7k4q', 'GH26 7K4Q', 'gh267k4q', '7k4q', ' 7 k 4 q ', 'GH26-7K4Q\n', 'gh26.7k4q']) expect(normalizeCode(t, P), t).toBe('GH26-7K4Q')
  })
  it('is null when too short, empty, or only symbols', () => {
    for (const t of ['', '   ', 'gh26', 'gh26-', '7k4', '---', '💥💥💥💥💥']) expect(normalizeCode(t, P), t).toBeNull()
  })
  it('round-trips every code the app makes', () => {
    for (let i = 0; i < 500; i++) { const c = newPassCode(P); expect(normalizeCode(c, P)).toBe(c); expect(normalizeCode(c.toLowerCase(), P)).toBe(c) }
  })
})

describe('pass codes and tokens', () => {
  it('a pass code is GH26- and 5 easy characters (no 0, 1, I, L, O, U)', () => {
    for (let i = 0; i < 500; i++) expect(newPassCode(P)).toMatch(/^GH26-[2-9A-HJKMNP-TV-Z]{5}$/)
  })
  it('another prefix works the same way, and a pass of one prefix is not a pass of another', () => {
    expect(newPassCode('HC27')).toMatch(/^HC27-/)
    expect(normalizeCode('hc27 7k4q', 'HC27')).toBe('HC27-7K4Q')
    expect(parseQr('HC27:abc', 'HC27')).toBe('abc')
    expect(parseQr('GH26:abc', 'HC27')).toBeNull()
  })
  it('a QR token is 22 url-safe characters and never repeats', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 2000; i++) { const t = newQrToken(); expect(t).toMatch(/^[A-Za-z0-9_-]{22}$/); seen.add(t) }
    expect(seen.size).toBe(2000)
  })
  it('qrPayload and parseQr are inverses, and refuse anything else', () => {
    const t = newQrToken()
    expect(parseQr(qrPayload(t, P), P)).toBe(t)
    expect(parseQr('  ' + qrPayload(t, P) + '\n', P)).toBe(t)
    for (const bad of ['', 'GH26:', 'gh26:abc', 'https://example.com/pay', 'GH26', 'HTTP://GH26:abc', '\u0000']) expect(parseQr(bad, P), bad).toBeNull()
  })
})

describe('newId', () => {
  const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  it('is a version 4 UUID', () => expect(newId()).toMatch(V4))
  it('still is when crypto.randomUUID is missing (an http origin)', () => {
    const real = globalThis.crypto
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) })
    const seen = new Set<string>()
    for (let i = 0; i < 500; i++) { const id = newId(); expect(id).toMatch(V4); seen.add(id) }
    expect(seen.size).toBe(500)
  })
})
