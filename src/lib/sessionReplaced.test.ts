// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ev, party, T0 } from '../test/fixtures.ts'

const order: string[] = []
const pushBatch = vi.fn(async (items: { id: string }[]) => { order.push('push'); return items.map((i) => ({ id: i.id, status: 'accepted' as const })) })
const checkSession = vi.fn<() => Promise<'ok' | 'replaced' | 'unknown'>>()
const fetchChanges = vi.fn(async () => { order.push('pull'); return { parties: [], events: [], cursors: { party: 0, event: 0 } } })
vi.mock('../backend/index.ts', () => ({ backend: { pushBatch, ping: async () => true, checkSession, fetchChanges } }))

const { db } = await import('./db.ts')
const { prefs } = await import('./prefs.ts')
const { net, syncCycle } = await import('./sync.ts')

const ME = { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'A', role: 'volunteer' as const }
let clock = 1_800_000_000_000

async function addScan() {
  const p = party()
  const e = ev(p.id, 'entry', 1, T0)
  await db.events.put(e)
  await db.outbox.put({ id: e.id, type: 'event', payload: e, attempts: 0, createdAt: T0 })
}
// One whole sync cycle, awaited: no sleeping, so a slow machine cannot make a test miss the end of it.
const cycle = () => syncCycle()

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  clock += 60_000 // past the 10 s throttle of the previous test
  vi.setSystemTime(clock)
  order.length = 0
  net.set({ online: true })
  pushBatch.mockClear()
  checkSession.mockReset()
  fetchChanges.mockClear()
  await Promise.all([db.parties.clear(), db.events.clear(), db.outbox.clear()])
  prefs.set({ session: ME, wipePending: false, sessionExpired: false, replaced: false, rosterAt: Date.now() })
})
afterEach(() => vi.useRealTimers())

describe('one account, one device', () => {
  it('sends unsent scans before it asks whether the login was replaced', async () => {
    await addScan()
    checkSession.mockImplementation(async () => { order.push('check'); return 'replaced' })
    await cycle()
    expect(order.slice(0, 2)).toEqual(['push', 'check'])
    expect(await db.outbox.count()).toBe(0)
    expect(prefs.get().replaced).toBe(true)
    expect(prefs.get().session).not.toBeNull() // identity stays, so a later sign-in can tell it is the same person
  })

  it('stops pulling once the login was replaced', async () => {
    checkSession.mockResolvedValue('replaced')
    await cycle()
    expect(fetchChanges).not.toHaveBeenCalled()
  })

  it('an unanswered or healthy check changes nothing', async () => {
    checkSession.mockResolvedValueOnce('unknown')
    await cycle()
    expect(prefs.get().replaced).toBe(false)
    clock += 60_000
    vi.setSystemTime(clock)
    checkSession.mockResolvedValueOnce('ok')
    await cycle()
    expect(prefs.get().replaced).toBe(false)
    expect(fetchChanges).toHaveBeenCalledTimes(2)
  })

  it('a check that throws does not sign anyone out', async () => {
    checkSession.mockRejectedValue(new Error('offline'))
    await cycle()
    expect(prefs.get().replaced).toBe(false)
  })

  it('asks at most every ten seconds', async () => {
    checkSession.mockResolvedValue('ok')
    await cycle()
    await cycle()
    expect(checkSession).toHaveBeenCalledTimes(1)
  })
})
