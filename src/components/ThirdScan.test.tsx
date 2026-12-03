// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { party } from '../test/fixtures.ts'

vi.mock('../backend/index.ts', () => ({ backend: { pushBatch: async () => [], ping: async () => false } }))

const { db } = await import('../lib/db.ts')
const { prefs } = await import('../lib/prefs.ts')
const { net } = await import('../lib/sync.ts')
const { setCampus, getCampus } = await import('../lib/campus.ts')
const { checkIn, scanAtSecurity, voidEvent } = await import('../lib/actions.ts')
const { ResultFlow } = await import('./ResultFlow.tsx')

const p = { ...party({ spouse: 'yes', children: 1 }), id: 'p-third' }
const other = { ...party({ spouse: 'no', children: 0 }), id: 'p-other', passCode: 'GH26-OTHER', qrToken: 'other-token' }
const at = (counter: string, securityStep = true) => {
  setCampus({ ...getCampus(), securityStep })
  prefs.set({ session: { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'Asha Rao', role: 'volunteer' }, counter, wipePending: false })
}

beforeEach(async () => {
  await Promise.all([db.parties.clear(), db.events.clear(), db.outbox.clear()])
  await db.parties.bulkPut([p, other])
  net.set({ online: false })
  at('SEC-1')
})
afterEach(cleanup)

/** Each test uses its own guest id, because the count lives as long as the app does. */
const fresh = async (id: string) => {
  await db.parties.put({ ...p, id, passCode: id, qrToken: id })
  return id
}

describe('three camera scans at Security', () => {
  it('check in the whole party on the third scan, not before', async () => {
    const id = await fresh('a')
    expect(await scanAtSecurity(id)).toEqual({ count: 1, event: null })
    expect(await scanAtSecurity(id)).toEqual({ count: 2, event: null })
    expect(await db.events.count()).toBe(0)
    const third = await scanAtSecurity(id)
    expect(third?.event).toMatchObject({ checkpoint: 'security', method: 'qr', qty: 3, alumnus: 1, spouse: 1, kids: 1 })
    expect(await scanAtSecurity(id)).toBeNull()
    expect(await db.events.count()).toBe(1)
  })
  it('count each guest apart', async () => {
    const id = await fresh('b')
    await scanAtSecurity(id)
    await scanAtSecurity(id)
    expect(await scanAtSecurity(other.id)).toEqual({ count: 1, event: null })
  })
  it('leave a guest who is already partly in alone, and start again after an undo', async () => {
    const id = await fresh('c')
    await scanAtSecurity(id)
    await scanAtSecurity(id)
    const manual = await checkIn(id, { alumnus: 1, spouse: 0, kids: 0, parents: 0 }, 'qr', 'security')
    expect(await scanAtSecurity(id)).toBeNull()
    await voidEvent(manual, 'Wrong guest')
    expect(await scanAtSecurity(id)).toEqual({ count: 1, event: null })
  })
  it('do nothing at Event check-in or at a campus without Security', async () => {
    const id = await fresh('d')
    at('GATE-1')
    expect(await scanAtSecurity(id)).toBeNull()
    at('SEC-1', false)
    expect(await scanAtSecurity(id)).toBeNull()
    expect(await db.events.count()).toBe(0)
  })
  it('show the third scan as a check-in, not as the repeat-scan alarm', async () => {
    const id = await fresh('e')
    await scanAtSecurity(id)
    await scanAtSecurity(id)
    const third = await scanAtSecurity(id)
    render(<MemoryRouter><ResultFlow flow={{ kind: 'guest', partyId: id, method: 'qr', scan: third! }} onClose={() => {}} /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Everyone is in')).toBeTruthy())
    expect(screen.getByText('Checked in on the 3rd scan.')).toBeTruthy()
    expect(document.querySelector('.rhead.alarm')).toBeNull()
  })
})
