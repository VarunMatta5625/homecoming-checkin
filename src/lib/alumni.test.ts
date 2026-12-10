// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AlumniRow } from './types.ts'

const fetchAlumni = vi.hoisted(() => vi.fn())
vi.mock('../backend/index.ts', () => ({ backend: { fetchAlumni } }))

const { alumniDb, clearLocalData } = await import('./db.ts')
const { prefs } = await import('./prefs.ts')
const { ALUMNI_TTL_MS, alumniStore, enoughToSearch, expireAlumni, NO_FILTER, openAlumni, prefillFrom, prepare, refreshAlumni, searchAlumni, wholeContact, wipeAlumni } = await import('./alumni.ts')

const rows: AlumniRow[] = [
  [1, '121810304050', 'Zoë Menon', 2010, 'School of Technology', 'BTECH, CSE', 'CSE', '1234'],
  [2, 'R-77AB', 'Asha Rao', 2015, 'School of Business', 'Bachelor of Business Administration', 'MGMT', '9999'],
  [3, '121810300001', 'Ravi Kumar Rao', null, 'GSHSS', '', '', ''],
]
const list = prepare(rows)
const names = (q: string, f = NO_FILTER) => searchAlumni(list, q, f, 60).shown.map((a) => a.name)

describe('searching the alumni list', () => {
  it('keeps name order and tidies the course', () => {
    expect(list.map((a) => a.name)).toEqual(['Asha Rao', 'Ravi Kumar Rao', 'Zoë Menon'])
    expect(list.map((a) => a.course)).toEqual(['BBA', '', 'B.Tech, CSE'])
    expect(list.map((a) => a.degree)).toEqual(['BBA', '', 'B.Tech'])
  })
  it('matches every word of a name in any order, ignoring accents', () => {
    expect(names('rao ravi')).toEqual(['Ravi Kumar Rao'])
    expect(names('zoe')).toEqual(['Zoë Menon'])
    expect(names('rao')).toEqual(['Asha Rao', 'Ravi Kumar Rao'])
    expect(names('nobody')).toEqual([])
  })
  it('matches a registration number, whole or in part', () => {
    expect(names('121810304050')).toEqual(['Zoë Menon'])
    expect(names('r-77ab')).toEqual(['Asha Rao'])
    expect(names('1218103')).toEqual(['Ravi Kumar Rao', 'Zoë Menon'])
  })
  it('matches the last 4 digits of a mobile, typed alone or as the whole number', () => {
    expect(names('1234')).toEqual(['Zoë Menon'])
    expect(names('98765 09999')).toEqual(['Asha Rao'])
    expect(names('12345')).toEqual([])
  })
  it('keeps the campus of a result from a search of every campus', () => {
    expect(prepare([[9, 'R-9', 'Far Away', 2000, '', '', '', '', 'HYD']])[0]!.campus).toBe('HYD')
    expect(list[0]!.campus).toBeUndefined()
  })
  it('asks about every campus only with 3 letters or 4 digits', () => {
    expect(['ravi', 'abc', '1234', '+91 98765 43210'].every(enoughToSearch)).toBe(true)
    expect(['', 'ab', 'a b', '123', '12 3'].some(enoughToSearch)).toBe(false)
  })
  it('combines filters, and counts everyone while showing only the first ones', () => {
    expect(names('', { ...NO_FILTER, year: 2010 })).toEqual(['Zoë Menon'])
    expect(names('rao', { ...NO_FILTER, school: 'School of Business', degree: 'BBA', department: 'MGMT' })).toEqual(['Asha Rao'])
    expect(searchAlumni(list, '', NO_FILTER, 1)).toMatchObject({ total: 3, shown: [{ name: 'Asha Rao' }] })
  })
  it('asks the server only for a whole mobile or email', () => {
    expect(['+91 98765 43210', 'a@b.co'].every(wholeContact)).toBe(true)
    expect(['1234', 'asha', 'a@b', '121810'].some(wholeContact)).toBe(false)
  })
})

describe('filling in the on-spot form', () => {
  const campus = { schools: ['School of Technology'], minBatchYear: 1984, maxBatchYear: 2026 }
  it('takes what the form would accept', () => {
    expect(prefillFrom(list[2]!, campus)).toEqual({ name: 'Zoë Menon', batchYear: 2010, school: 'School of Technology', course: 'B.Tech, CSE' })
  })
  it('leaves an unknown school or year for the volunteer', () => {
    expect(prefillFrom(list[1]!, campus)).toMatchObject({ batchYear: null, school: null, course: '' })
    expect(prefillFrom({ ...list[2]!, batchYear: 1960 }, campus).batchYear).toBeNull()
  })
})

describe('the copy on the phone', () => {
  const session = { actorId: 'u1', email: 'a@b.co', name: 'A', role: 'volunteer' as const }
  beforeEach(async () => {
    prefs.set({ session, campusCode: 'BLR', rosterAt: 1, wipePending: false, accessRemoved: false, replaced: false })
    await wipeAlumni()
    fetchAlumni.mockReset().mockResolvedValue(rows)
    vi.useRealTimers()
  })
  const stored = async () => (await alumniDb.list.count()) || undefined
  const age = (ms: number) => alumniDb.list.put({ key: 'meta', campus: 'u1|BLR', at: Date.now() - ms })

  it('downloads once, and loads into memory only when opened', async () => {
    await refreshAlumni()
    await refreshAlumni()
    expect(fetchAlumni).toHaveBeenCalledTimes(1)
    expect(await alumniDb.list.get('list')).toMatchObject({ rows: { length: 3 } })
    expect(alumniStore.get().list).toBeNull()
    await openAlumni()
    expect(alumniStore.get().list).toHaveLength(3)
  })
  it('does not download before the guest list, or for nobody', async () => {
    prefs.set({ rosterAt: null })
    await refreshAlumni()
    prefs.set({ rosterAt: 1, session: null })
    await refreshAlumni()
    expect(fetchAlumni).not.toHaveBeenCalled()
  })
  it('is deleted after a day, with or without signal', async () => {
    await refreshAlumni()
    await age(ALUMNI_TTL_MS - 60000)
    await expireAlumni()
    expect(await stored()).toBeDefined()
    await age(ALUMNI_TTL_MS + 1)
    await expireAlumni()
    expect(await stored()).toBeUndefined()
    expect(alumniStore.get().list).toBeNull()
  })
  it.each([
    ['signing out', { session: null }],
    ['losing access', { accessRemoved: true }],
    ['being replaced by another phone', { replaced: true }],
    ['moving campus', { campusCode: 'HYD' }],
  ])('is deleted on %s', async (_, patch) => {
    await openAlumni()
    prefs.set(patch)
    await vi.waitFor(async () => expect(await stored()).toBeUndefined())
    expect(alumniStore.get().list).toBeNull()
  })
  it('reads only the small record while nobody has the list open', async () => {
    await refreshAlumni()
    const get = vi.spyOn(alumniDb.list, 'get')
    await expireAlumni()
    await refreshAlumni()
    expect(get.mock.calls.map((c) => c[0])).toEqual(['meta', 'meta'])
    get.mockRestore()
  })
  it('does not keep an empty download for a day', async () => {
    fetchAlumni.mockResolvedValue([])
    await openAlumni()
    expect(await stored()).toBeUndefined()
    expect(alumniStore.get()).toMatchObject({ status: 'error', error: 'No alumni are loaded for this campus yet.' })
    fetchAlumni.mockResolvedValue(rows)
    await openAlumni(true)
    expect(alumniStore.get().list).toHaveLength(3)
  })
  it('goes with the rest of the local data', async () => {
    await refreshAlumni()
    await clearLocalData()
    expect(await stored()).toBeUndefined()
  })
  it('is not written by a download that finishes after sign-out', async () => {
    let done!: (r: AlumniRow[]) => void
    fetchAlumni.mockReturnValue(new Promise<AlumniRow[]>((r) => (done = r)))
    const going = refreshAlumni()
    await vi.waitFor(() => expect(fetchAlumni).toHaveBeenCalled())
    prefs.set({ session: null })
    done(rows)
    await going
    expect(await stored()).toBeUndefined()
  })
  it('is downloaded again when asked, and the old copy stays if that fails', async () => {
    await openAlumni()
    fetchAlumni.mockRejectedValueOnce(new Error('no signal'))
    await refreshAlumni(true)
    expect(alumniStore.get()).toMatchObject({ status: 'ready', error: 'no signal' })
    expect(alumniStore.get().list).toHaveLength(3)
    expect(await alumniDb.list.get('list')).toMatchObject({ rows: { length: 3 } })
    fetchAlumni.mockResolvedValue(rows.slice(0, 2))
    await refreshAlumni(true)
    expect(alumniStore.get()).toMatchObject({ status: 'ready', error: null })
    expect(alumniStore.get().list).toHaveLength(2)
  })
  it('after a failure says why, waits before trying again, and Try again does not wait', async () => {
    fetchAlumni.mockRejectedValue(new Error('no signal'))
    await refreshAlumni()
    expect(alumniStore.get()).toMatchObject({ status: 'error', error: 'no signal' })
    await refreshAlumni()
    expect(fetchAlumni).toHaveBeenCalledTimes(1)
    fetchAlumni.mockResolvedValue(rows)
    await openAlumni(true)
    expect(alumniStore.get().list).toHaveLength(3)
  })
})
