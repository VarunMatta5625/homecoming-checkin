// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OutboxItem } from '../lib/types.ts'
import { party } from '../test/fixtures.ts'

const pushBatch = vi.fn(async (items: OutboxItem[]) => items.map((i) => ({ id: i.id, status: 'rejected' as const, reason: 'Unknown item type' })))
vi.mock('../backend/index.ts', () => ({ backend: { pushBatch, ping: async () => false } }))

const { db } = await import('../lib/db.ts')
const { prefs } = await import('../lib/prefs.ts')
const { flush, net } = await import('../lib/sync.ts')
const { setCampus, getCampus } = await import('../lib/campus.ts')
const { checkIn, scanAtSecurity } = await import('../lib/actions.ts')
const { ResultFlow } = await import('./ResultFlow.tsx')

const p = { ...party({ spouse: 'yes', children: 1 }), id: 'p-third' }
const at = (counter: string, securityStep = true) => {
  setCampus({ ...getCampus(), securityStep })
  prefs.set({ session: { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'Asha Rao', role: 'volunteer' }, counter, wipePending: false })
}
/** The check-in as it comes back from the server. */
const fromServer = (id: string) => db.events.put({ id, partyId: p.id, checkpoint: 'security', action: 'pass', qty: 3, alumnus: 1, spouse: 1, kids: 1, parents: 0, method: 'qr', actorId: 'x', actorName: 'Kiran B.', counter: 'SEC-2', deviceId: 'other', clientAt: Date.now() })
const sheet = (scan: string) => render(<MemoryRouter><ResultFlow flow={{ kind: 'guest', partyId: p.id, method: 'qr', scan }} onClose={() => {}} /></MemoryRouter>)

beforeEach(async () => {
  await Promise.all([db.parties.clear(), db.events.clear(), db.outbox.clear()])
  await db.parties.put(p)
  net.set({ online: false })
  at('SEC-1')
})
afterEach(cleanup)

describe('camera scans at Security', () => {
  it('queue one item for the server each time and save no check-in on the phone', async () => {
    const first = await scanAtSecurity(p.id)
    await scanAtSecurity(p.id)
    await scanAtSecurity(p.id)
    const queued = await db.outbox.toArray()
    expect(queued.map((i) => i.type)).toEqual(['seen', 'seen', 'seen'])
    expect(queued.find((i) => i.id === first)?.payload).toMatchObject({ partyId: p.id, counter: 'SEC-1' })
    expect(await db.events.count()).toBe(0)
  })
  it('are not counted at Event check-in, without a Security stage, or once someone is in', async () => {
    at('GATE-1')
    expect(await scanAtSecurity(p.id)).toBeNull()
    at('SEC-1', false)
    expect(await scanAtSecurity(p.id)).toBeNull()
    at('SEC-1')
    await fromServer('already')
    expect(await scanAtSecurity(p.id)).toBeNull()
    expect(await db.outbox.count()).toBe(0)
  })
  it('not sent yet are dropped by a check-in by hand', async () => {
    await scanAtSecurity(p.id)
    await checkIn(p.id, { alumnus: 1, spouse: 0, kids: 0, parents: 0 }, 'qr', 'security')
    expect((await db.outbox.toArray()).map((i) => i.type)).toEqual(['event'])
  })
  it('refused by the server are dropped without a sync failure', async () => {
    await scanAtSecurity(p.id)
    net.set({ online: true })
    await flush()
    expect(await db.outbox.count()).toBe(0)
  })
  it('show the check-in this scan caused, not the repeat-scan alarm', async () => {
    const id = (await scanAtSecurity(p.id))!
    sheet(id)
    await waitFor(() => expect(screen.getByText(/No signal: this scan counts only after/)).toBeTruthy())
    await fromServer(id)
    await waitFor(() => expect(screen.getByText('Checked in on the 3rd scan.')).toBeTruthy())
    expect(document.querySelector('.rhead.alarm')).toBeNull()
  })
  it('alarm when the guest turns out to be in already from another scan', async () => {
    const id = (await scanAtSecurity(p.id))!
    await fromServer('someone-else')
    sheet(id)
    await waitFor(() => expect(document.querySelector('.rhead.alarm')).not.toBeNull())
  })
})
