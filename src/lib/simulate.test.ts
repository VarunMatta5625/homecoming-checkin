// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { party } from '../test/fixtures.ts'

vi.mock('../backend/index.ts', () => ({ backend: { pushBatch: async () => [], ping: async () => false } }))

const { db } = await import('./db.ts')
const { prefs } = await import('./prefs.ts')
const { net } = await import('./sync.ts')
const { getCampus, setCampus } = await import('./campus.ts')
const { scanPass, simulationGuests, verdictOf } = await import('./simulate.ts')

const guest = (id: string, passCode: string, over: Record<string, unknown> = {}) => ({ ...party({}), id, passCode, qrToken: 'tok-' + id, ...over })

beforeEach(async () => {
  await Promise.all([db.parties.clear(), db.events.clear(), db.outbox.clear()])
  net.set({ online: false })
  setCampus({ ...getCampus(), securityStep: false })
  prefs.set({ session: { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'Dev One', role: 'dev' }, counter: 'GATE-1', wipePending: false })
})

describe('simulationGuests', () => {
  it('takes guest-list passes only, in pass-code order, up to the count', async () => {
    await db.parties.bulkAdd([guest('p1', 'GH26-C'), guest('p2', 'GH26-A'), guest('p3', 'GH26-B', { source: 'onspot' }), guest('p4', 'GH26-D', { deletedAt: '2026-12-01' }), guest('p5', 'GH26-E')])
    expect((await simulationGuests(2)).map((p) => p.id)).toEqual(['p2', 'p1'])
  })
})

describe('scanPass', () => {
  it('checks a guest in once, then reports them already in', async () => {
    const p = guest('p1', 'GH26-A')
    await db.parties.add(p)
    const first = await scanPass(p, 'entry')
    expect(first.state).toBe('in')
    expect((await db.outbox.get(first.eventId!))?.type).toBe('event')
    expect((await scanPass(p, 'entry')).state).toBe('already')
  })

  it('blocks a guest who has not cleared the stage before', async () => {
    const p = guest('p1', 'GH26-A')
    await db.parties.add(p)
    const r = await scanPass(p, 'dinner')
    expect(r.state).toBe('blocked')
    expect(r.note).toContain('Event check-in')
  })
})

describe('verdictOf', () => {
  it('reads the outbox: waiting, refused with the reason, then synced once the row is gone', async () => {
    await db.outbox.add({ id: 'e1', type: 'event', payload: {} as never, attempts: 0, createdAt: 1 })
    expect(await verdictOf('e1')).toBe('waiting')
    await db.outbox.update('e1', { lastError: 'Nope' })
    expect(await verdictOf('e1')).toEqual({ refused: 'Nope' })
    await db.outbox.delete('e1')
    expect(await verdictOf('e1')).toBe('synced')
  })
})
