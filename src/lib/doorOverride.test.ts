// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { party } from '../test/fixtures.ts'
import type { Role } from './types.ts'

vi.mock('../backend/index.ts', () => ({ backend: { pushBatch: async () => [], ping: async () => false } }))

const { db } = await import('./db.ts')
const { prefs } = await import('./prefs.ts')
const { net } = await import('./sync.ts')
const { checkIn } = await import('./actions.ts')

const p = { ...party({ spouse: 'no', children: 1 }), id: 'p-door' }
const who = (kids: number, parents: number, alumnus = 1, siblings = 0) => ({ alumnus, spouse: 0, kids, parents, siblings })
const signIn = (role: Role) => prefs.set({ session: { actorId: '0b3b68f0-0000-4000-8000-000000000002', email: 'a@b.co', name: 'Asha Rao', role }, counter: 'GATE-1', wipePending: false })

beforeEach(async () => {
  await Promise.all([db.parties.clear(), db.events.clear(), db.outbox.clear()])
  await db.parties.put(p)
  net.set({ online: false })
})

describe('kids, parents and siblings at the door', () => {
  it('lets a volunteer check in what the list says with no reason', async () => {
    signIn('volunteer')
    const e = await checkIn(p.id, who(1, 0), 'search')
    expect(e.kids).toBe(1)
    expect(e.reason).toBeUndefined()
  })
  it('asks a volunteer for a reason above the list, then keeps it on the scan with the parents', async () => {
    signIn('volunteer')
    await expect(checkIn(p.id, who(3, 0), 'search')).rejects.toThrow('Pick a reason')
    await expect(checkIn(p.id, who(1, 2), 'search')).rejects.toThrow('Pick a reason')
    const e = await checkIn(p.id, who(3, 2), 'search', 'entry', 'Guest brought family')
    expect(e).toMatchObject({ kids: 3, parents: 2, qty: 6, reason: 'Guest brought family' })
    expect(await db.outbox.count()).toBe(1)
  })
  it('stops a volunteer at 3 kids and 2 parents, and staff the same', async () => {
    for (const role of ['volunteer', 'staff'] as const) {
      signIn(role)
      await expect(checkIn(p.id, who(5, 0), 'search', 'entry', 'Guest brought family')).rejects.toThrow('More people than the pass allows')
      await expect(checkIn(p.id, who(1, 4), 'search', 'entry', 'Guest brought family')).rejects.toThrow('More people than the pass allows')
    }
    expect(await db.events.count()).toBe(0)
  })
  it('counts the limit over every scan of the same pass, not per scan', async () => {
    signIn('volunteer')
    await checkIn(p.id, who(2, 0), 'search', 'entry', 'Guest brought family')
    await expect(checkIn(p.id, who(0, 0, 0), 'search')).rejects.toThrow('Choose who')
    await expect(checkIn(p.id, who(3, 0, 0), 'search', 'entry', 'Guest brought family')).rejects.toThrow('More people than the pass allows')
    await checkIn(p.id, { alumnus: 0, spouse: 0, kids: 1, parents: 2, siblings: 0 }, 'search', 'entry', 'Guest brought family')
    expect(await db.events.count()).toBe(2)
  })
  it('needs a reason for siblings, counts them as above the list, and stops a volunteer at 3', async () => {
    signIn('volunteer')
    await expect(checkIn(p.id, who(0, 0, 0, 1), 'search')).rejects.toThrow('Pick a reason')
    const e = await checkIn(p.id, who(0, 0, 0, 3), 'search', 'entry', 'Guest brought family')
    expect(e).toMatchObject({ siblings: 3, qty: 3, reason: 'Guest brought family' })
    expect((await db.outbox.get(e.id))?.payload).toMatchObject({ siblings: 3, qty: 3 })   // what push_batch is sent
    await expect(checkIn(p.id, who(0, 0, 0, 1), 'search', 'entry', 'Guest brought family')).rejects.toThrow('More people than the pass allows')
    expect(await db.events.count()).toBe(1)
  })
  it('lets an admin count 50 siblings with no reason, and refuses 51', async () => {
    signIn('admin')
    const e = await checkIn(p.id, who(0, 0, 0, 50), 'search')
    expect(e).toMatchObject({ siblings: 50, qty: 50 })
    expect(e.reason).toBeUndefined()
    await expect(checkIn(p.id, who(0, 0, 0, 1), 'search')).rejects.toThrow('More people than the pass allows')
  })
  it('lets an admin go to 50 with no reason, and refuses 51', async () => {
    signIn('admin')
    const e = await checkIn(p.id, who(50, 50), 'search')
    expect(e).toMatchObject({ kids: 50, parents: 50 })
    expect(e.reason).toBeUndefined()
    await expect(checkIn(p.id, { alumnus: 0, spouse: 0, kids: 1, parents: 0, siblings: 0 }, 'search')).rejects.toThrow('More people than the pass allows')
  })
})
