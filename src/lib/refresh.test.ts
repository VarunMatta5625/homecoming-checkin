// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ev, party, T0 } from '../test/fixtures.ts'

const server = vi.hoisted(() => ({
  ping: vi.fn(),
  pushBatch: vi.fn(),
  fetchChanges: vi.fn(),
  fetchAlumni: vi.fn(),
}))
vi.mock('../backend/index.ts', () => ({ backend: server }))

const { alumniDb, db } = await import('./db.ts')
const { prefs } = await import('./prefs.ts')
const { wipeAlumni } = await import('./alumni.ts')
const { refreshAll } = await import('./sync.ts')

const ME = { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'A', role: 'volunteer' as const }
const guest = party()

async function addScan() {
  const e = ev(guest.id, 'entry', 1, T0)
  await db.events.put(e)
  await db.outbox.put({ id: e.id, type: 'event', payload: e, attempts: 0, createdAt: T0 })
}

beforeEach(async () => {
  server.ping.mockReset().mockResolvedValue(true)
  server.pushBatch.mockReset().mockImplementation(async (items: { id: string }[]) => items.map((i) => ({ id: i.id, status: 'accepted' })))
  server.fetchChanges.mockReset().mockResolvedValue({ parties: [guest], events: [], cursors: { party: 9, event: 9 } })
  server.fetchAlumni.mockReset().mockResolvedValue([[1, 'R-1', 'Asha Rao', 2015, '', '', '', '']])
  await Promise.all([db.parties.clear(), db.events.clear(), db.outbox.clear()])
  prefs.set({ session: ME, campusCode: 'VSKP', wipePending: false, sessionExpired: false, replaced: false, rosterAt: 1, partyCursor: 5, eventCursor: 5 })
  await wipeAlumni()
})

describe('refreshing everything from the sync pill', () => {
  it('sends what is waiting, then downloads guests from the start and the alumni list again', async () => {
    await addScan()
    await alumniDb.list.bulkPut([{ key: 'list', rows: [] }, { key: 'meta', campus: ME.actorId + '|VSKP', at: Date.now() }])
    await refreshAll()
    expect(server.pushBatch).toHaveBeenCalled()
    expect(server.fetchChanges).toHaveBeenCalledWith({ party: 0, event: 0 })
    expect(await db.parties.get(guest.id)).toBeDefined()
    expect(prefs.get().partyCursor).toBe(9)
    expect(await alumniDb.list.get('list')).toMatchObject({ rows: { length: 1 } })
  })
  it('changes nothing without signal', async () => {
    server.ping.mockResolvedValue(false)
    await expect(refreshAll()).rejects.toThrow('No signal')
    expect(server.fetchChanges).not.toHaveBeenCalled()
    expect(server.fetchAlumni).not.toHaveBeenCalled()
  })
  it('does not download over changes that could not be sent', async () => {
    await addScan()
    server.pushBatch.mockRejectedValue(new Error('network'))
    await expect(refreshAll()).rejects.toThrow('still waiting')
    expect(server.fetchChanges).not.toHaveBeenCalled()
    expect(await db.outbox.count()).toBe(1)
  })
  it('keeps the saved guests and says so when the download fails', async () => {
    await db.parties.put(guest)
    server.fetchChanges.mockRejectedValue(new Error('network'))
    await expect(refreshAll()).rejects.toThrow('guest list could not be downloaded')
    expect(await db.parties.count()).toBe(1)
    expect(prefs.get().partyCursor).toBe(5)
  })
})
