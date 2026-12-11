// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { party } from '../test/fixtures.ts'

vi.mock('../backend/index.ts', () => ({ backend: { pushBatch: async () => [], ping: async () => false } }))

const { db } = await import('./db.ts')
const { prefs } = await import('./prefs.ts')
const { net } = await import('./sync.ts')
const { checkIn, voidEvent, resetEntry } = await import('./actions.ts')

const p = { ...party({ spouse: 'no', children: 0 }), id: 'p-race' }

beforeEach(async () => {
  await Promise.all([db.parties.clear(), db.events.clear(), db.outbox.clear()])
  await db.parties.put(p)
  net.set({ online: false })
  prefs.set({ session: { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'Asha Rao', role: 'admin' }, counter: 'GATE-1', wipePending: false })
})

describe('double taps', () => {
  it('two check-ins of the same alumnus at once save one scan', async () => {
    const results = await Promise.allSettled([checkIn(p.id, { alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 0 }, 'search'), checkIn(p.id, { alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 0 }, 'search')])
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1)
    expect(await db.events.count()).toBe(1)
    expect(await db.outbox.count()).toBe(1)
  })
  it('three undos of the same scan at once save one void', async () => {
    const scan = await checkIn(p.id, { alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 0 }, 'search')
    await Promise.allSettled([voidEvent(scan, 'Wrong guest'), voidEvent(scan, 'Wrong guest'), voidEvent(scan, 'Wrong guest')])
    expect(await db.events.filter((e) => e.action === 'void').count()).toBe(1)
    expect(await db.outbox.count()).toBe(2)
  })
  it('two admin resets at once void each scan once', async () => {
    await checkIn(p.id, { alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 0 }, 'search')
    await Promise.allSettled([resetEntry(p.id, 'Wrong guest'), resetEntry(p.id, 'Wrong guest')])
    expect(await db.events.filter((e) => e.action === 'void').count()).toBe(1)
  })
})
