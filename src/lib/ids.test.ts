import { afterEach, describe, expect, it, vi } from 'vitest'
import { newId, newPassCode, newQrToken, normalizeCode, parseQr, qrPayload } from './ids.ts'

afterEach(() => vi.unstubAllGlobals())

describe('normalizeCode', () => {
  it('turns what a volunteer types into the printed form', () => {
    for (const t of ['gh26-7k4q', 'GH26 7K4Q', 'gh267k4q', '7k4q', ' 7 k 4 q ', 'GH26-7K4Q\n', 'gh26.7k4q']) expect(normalizeCode(t), t).toBe('GH26-7K4Q')
  })
  it('is null when too short, empty, or only symbols', () => {
    for (const t of ['', '   ', 'gh26', 'gh26-', '7k4', '---', '💥💥💥💥💥']) expect(normalizeCode(t), t).toBeNull()
  })
  it('round-trips every code the app makes', () => {
    for (let i = 0; i < 500; i++) { const c = newPassCode(); expect(normalizeCode(c)).toBe(c); expect(normalizeCode(c.toLowerCase())).toBe(c) }
  })
})

describe('pass codes and tokens', () => {
  it('a pass code is GH26- and 5 easy characters (no 0, 1, I, L, O, U)', () => {
    for (let i = 0; i < 500; i++) expect(newPassCode()).toMatch(/^GH26-[2-9A-HJKMNP-TV-Z]{5}$/)
  })
  it('a QR token is 22 url-safe characters and never repeats', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 2000; i++) { const t = newQrToken(); expect(t).toMatch(/^[A-Za-z0-9_-]{22}$/); seen.add(t) }
    expect(seen.size).toBe(2000)
  })
  it('qrPayload and parseQr are inverses, and refuse anything else', () => {
    const t = newQrToken()
    expect(parseQr(qrPayload(t))).toBe(t)
    expect(parseQr('  ' + qrPayload(t) + '\n')).toBe(t)
    for (const bad of ['', 'GH26:', 'gh26:abc', 'https://example.com/pay', 'GH26', 'HTTP://GH26:abc', '\u0000']) expect(parseQr(bad), bad).toBeNull()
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
