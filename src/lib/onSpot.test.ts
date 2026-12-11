// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../backend/index.ts', () => ({ backend: { pushBatch: async () => [], ping: async () => false } }))

const { db } = await import('./db.ts')
const { prefs } = await import('./prefs.ts')
const { net } = await import('./sync.ts')
const { setCampus, getCampus } = await import('./campus.ts')
const { registerOnSpot } = await import('./actions.ts')

const input = { name: 'Asha Rao', mobile: '9000000001', email: '', batchYear: 2010, school: 'School of Technology', course: 'B.Tech', spouse: 'yes' as const, children: 1, parents: 0, parking: 'none' as const, duplicateOf: null }

beforeEach(async () => {
  await Promise.all([db.parties.clear(), db.events.clear(), db.outbox.clear()])
  net.set({ online: false })
  prefs.set({ session: { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'Asha Rao', role: 'volunteer' }, counter: 'GATE-1', wipePending: false })
})

describe('registering a guest on the spot', () => {
  it('where Verification or Security comes first, saves and queues the guest without checking them in', async () => {
    setCampus({ ...getCampus(), securityStep: true, verificationStep: true })
    const { party, entry } = await registerOnSpot(input)
    expect(entry).toBeNull()
    expect(await db.parties.get(party.id)).toBeDefined()
    expect(await db.events.count()).toBe(0)
    expect((await db.outbox.toArray()).map((o) => o.type)).toEqual(['party'])
  })
  it('elsewhere checks the whole party in at Event check-in', async () => {
    setCampus({ ...getCampus(), securityStep: false, verificationStep: false })
    const { entry } = await registerOnSpot(input)
    expect(entry).toMatchObject({ checkpoint: 'entry', qty: 3 })
    expect((await db.outbox.orderBy('createdAt').toArray()).map((o) => o.type)).toEqual(['party', 'event'])
  })
  it('counts siblings with that check-in: a volunteer gives a reason, up to 3', async () => {
    setCampus({ ...getCampus(), securityStep: false, verificationStep: false })
    await expect(registerOnSpot({ ...input, siblings: 2 })).rejects.toThrow('Pick a reason')
    expect(await db.parties.count()).toBe(0)
    const { party, entry } = await registerOnSpot({ ...input, siblings: 5, reason: 'Guest brought family' })
    expect(entry).toMatchObject({ checkpoint: 'entry', siblings: 3, qty: 6, reason: 'Guest brought family' })
    expect(party.partySize).toBe(3)
  })
  it('lets an admin count up to 50 siblings with no reason', async () => {
    setCampus({ ...getCampus(), securityStep: false, verificationStep: false })
    prefs.set({ session: { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'Asha Rao', role: 'admin' } })
    const { entry } = await registerOnSpot({ ...input, siblings: 40 })
    expect(entry).toMatchObject({ siblings: 40, qty: 43 })
    expect(entry?.reason).toBeUndefined()
  })
  it('records no siblings where registering checks nobody in', async () => {
    setCampus({ ...getCampus(), securityStep: true, verificationStep: false })
    const { entry } = await registerOnSpot({ ...input, siblings: 2, reason: 'Guest brought family' })
    expect(entry).toBeNull()
  })
})
