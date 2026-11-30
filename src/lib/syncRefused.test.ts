// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ev, party, T0 } from '../test/fixtures.ts'

const pushBatch = vi.fn()
vi.mock('../backend/index.ts', () => ({ backend: { pushBatch, ping: async () => true } }))

const { db } = await import('./db.ts')
const { prefs } = await import('./prefs.ts')
const { flush, net } = await import('./sync.ts')

beforeEach(async () => {
  pushBatch.mockReset()
  await Promise.all([db.parties.clear(), db.events.clear(), db.outbox.clear()])
  net.set({ online: true, syncing: false })
  prefs.set({ session: { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'A', role: 'volunteer' }, wipePending: false })
})

describe('flush and refused scans', () => {
  it('marks a refused event on the phone, and clears the mark when a retry is accepted', async () => {
    const p = party()
    const e = ev(p.id, 'entry', 1, T0)
    await db.events.put(e)
    await db.outbox.put({ id: e.id, type: 'event', payload: e, attempts: 0, createdAt: T0 })
    pushBatch.mockResolvedValueOnce([{ id: e.id, status: 'rejected', reason: 'The alumnus is already counted' }])
    await flush()
    expect((await db.events.get(e.id))?.refused).toBe('The alumnus is already counted')
    expect((await db.outbox.get(e.id))?.lastError).toBe('The alumnus is already counted')

    await db.outbox.update(e.id, { lastError: null })
    pushBatch.mockResolvedValueOnce([{ id: e.id, status: 'accepted' }])
    await flush()
    expect((await db.events.get(e.id))?.refused).toBeNull()
    expect(await db.outbox.count()).toBe(0)
  })
})
