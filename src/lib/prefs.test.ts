// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Node 25 ships its own localStorage that shadows jsdom's, so use a plain in-memory one.
function memoryStorage(seed: Record<string, string>) {
  const m = new Map(Object.entries(seed))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() }
}

async function load(stored: unknown) {
  vi.stubGlobal('localStorage', memoryStorage(stored === undefined ? {} : { 'gh26.prefs': typeof stored === 'string' ? stored : JSON.stringify(stored) }))
  vi.resetModules()
  return (await import('./prefs.ts')).prefs.get()
}

beforeEach(() => vi.unstubAllGlobals())

describe('prefs loaded from storage', () => {
  it('keeps good values', async () => {
    const p = await load({ counter: 'GATE-2', theme: 'dark', partyCursor: 12, eventCursor: 3, campusCode: 'BLR',
      session: { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'A', role: 'staff' } })
    expect(p.counter).toBe('GATE-2'); expect(p.theme).toBe('dark'); expect(p.partyCursor).toBe(12); expect(p.campusCode).toBe('BLR')
    expect(p.session?.role).toBe('staff')
  })
  it('drops values of the wrong type', async () => {
    const p = await load({ partyCursor: 'abc', eventCursor: -4, theme: 'neon', bigText: 'yes', counter: 7, campusCode: { x: 1 }, rosterAt: 'now', sessionExpired: 1 })
    expect(p.partyCursor).toBe(0); expect(p.eventCursor).toBe(0); expect(p.theme).toBe('auto'); expect(p.bigText).toBe(false)
    expect(p.counter).toBeNull(); expect(p.campusCode).toBeNull(); expect(p.rosterAt).toBeNull(); expect(p.sessionExpired).toBe(false)
  })
  it('drops a session that is not a whole session, or has an unknown role', async () => {
    expect((await load({ session: 'admin' })).session).toBeNull()
    expect((await load({ session: { actorId: 'x' } })).session).toBeNull()
    expect((await load({ session: { actorId: 'x', email: 'a@b.co', name: 'A', role: 'superuser' } })).session).toBeNull()
  })
  it('survives JSON that is not an object', async () => {
    for (const raw of ['5', '"abc"', '[1,2]', 'null', '{bad json']) {
      const p = await load(raw)
      expect(p.partyCursor).toBe(0); expect(p.session).toBeNull(); expect(Object.keys(p)).not.toContain('0')
    }
  })
})
