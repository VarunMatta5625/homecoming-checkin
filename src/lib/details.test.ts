// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { party } from '../test/fixtures.ts'

vi.mock('../backend/index.ts', () => ({ backend: { pushBatch: async () => [], ping: async () => false } }))

const { db } = await import('./db.ts')
const { prefs } = await import('./prefs.ts')
const { net } = await import('./sync.ts')
const { saveDetails } = await import('./actions.ts')
const { hasDetails, NO_DETAILS } = await import('./details.ts')

const p = { ...party({}), id: 'p-details' }
const as = (role: 'volunteer' | 'staff' | 'admin' | 'dev') => prefs.set({ session: { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'Asha Rao', role }, counter: 'GATE-1', wipePending: false })

beforeEach(async () => {
  await Promise.all([db.parties.clear(), db.events.clear(), db.outbox.clear()])
  await db.parties.put(p)
  net.set({ online: false })
  as('volunteer')
})

describe('saving what was noted at check-in', () => {
  it('queues the filled fields, trimmed, as a details item', async () => {
    await saveDetails(p.id, { location: ' Pune ', organisation: '', designation: 'Manager', note: '' })
    const [item] = await db.outbox.toArray()
    expect(item!.type).toBe('details')
    expect(item!.payload).toEqual({ partyId: p.id, location: 'Pune', organisation: '', designation: 'Manager', note: '' })
  })
  it('saves a partly filled form and a full one', async () => {
    await saveDetails(p.id, { ...NO_DETAILS, note: 'Met on stage' })
    await saveDetails(p.id, { location: 'A', organisation: 'B', designation: 'C', note: 'D' })
    expect(await db.outbox.count()).toBe(2)
  })
  it('queues nothing when every field is empty or blank', async () => {
    await saveDetails(p.id, NO_DETAILS)
    await saveDetails(p.id, { location: '  ', organisation: ' ', designation: '', note: '\n' })
    expect(await db.outbox.count()).toBe(0)
  })
  it('works for volunteers, admins and devs, not for staff', async () => {
    for (const role of ['volunteer', 'admin', 'dev'] as const) {
      as(role)
      await saveDetails(p.id, { ...NO_DETAILS, location: role })
    }
    as('staff')
    await saveDetails(p.id, { ...NO_DETAILS, location: 'staff' })
    expect(await db.outbox.count()).toBe(3)
  })
  it('knows when a form has anything in it', () => {
    expect(hasDetails(NO_DETAILS)).toBe(false)
    expect(hasDetails({ ...NO_DETAILS, note: 'x' })).toBe(true)
  })
})
