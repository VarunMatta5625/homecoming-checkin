import { beforeEach, describe, expect, it } from 'vitest'
import { ev, MIN, party, resetIds, T0, voidOf } from '../test/fixtures.ts'
import { eventKinds, liveEvents, partyState, registeredKinds, splitHeads } from './state.ts'

beforeEach(resetIds)

describe('partyState', () => {
  it('is not entered with no events, and expects the party size', () => {
    const p = party({ spouse: 'yes', children: 2 })
    const s = partyState(p, [])
    expect(s).toMatchObject({ entered: false, enteredAt: null, headcount: null, entitled: 4, needsReview: false })
    expect(s.registered).toEqual({ alumnus: 1, spouse: 1, kids: 2, parents: 0, siblings: 0 })
  })
  it('adds up scans that came in parts, by kind, and keeps the first one for time, gate and volunteer', () => {
    const p = party({ spouse: 'yes', children: 3 })
    const late = ev(p.id, 'entry', 2, T0 + 10 * MIN, { counter: 'GATE-2', actorName: 'Asha', alumnus: 0, spouse: 1, kids: 1 })
    const early = ev(p.id, 'entry', 2, T0, { counter: 'GATE-1', actorName: 'Ravi', alumnus: 1, spouse: 0, kids: 1 })
    const s = partyState(p, [late, early])
    expect(s).toMatchObject({ entered: true, enteredAt: T0, headcount: 4 })
    expect(s.stages.entry).toMatchObject({ firstCounter: 'GATE-1', firstBy: 'Ravi' })
    expect(s.stages.entry).toMatchObject({ alumnus: 1, spouse: 1, kids: 2, heads: 4, byCounter: { 'GATE-1': 2, 'GATE-2': 2 } })
  })
  it('keeps a total for each stage', () => {
    const p = party({ spouse: 'yes', children: 1 })
    const sec = ev(p.id, 'security', 3, T0, { alumnus: 1, spouse: 1, kids: 1, parents: 0, siblings: 0 })
    const ent = ev(p.id, 'entry', 2, T0 + MIN, { alumnus: 1, spouse: 0, kids: 1, parents: 0, siblings: 0 })
    const din = ev(p.id, 'dinner', 1, T0 + 2 * MIN, { alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 0 })
    const s = partyState(p, [sec, ent, din])
    expect(s.stages.security.heads).toBe(3)
    expect(s.stages.entry.heads).toBe(2)
    expect(s.stages.dinner).toMatchObject({ alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 0 })
    expect(s.headcount).toBe(2)
  })
  it('breaks a tie on the same time by which scan the server saw first', () => {
    const p = party({ children: 1 })
    const a = ev(p.id, 'entry', 1, T0, { receivedAt: T0 + 5, counter: 'GATE-2', alumnus: 1, spouse: 0, kids: 0 })
    const b = ev(p.id, 'entry', 1, T0, { receivedAt: T0 + 1, counter: 'GATE-1', alumnus: 0, spouse: 0, kids: 1 })
    expect(partyState(p, [a, b]).stages.entry.firstCounter).toBe('GATE-1')
  })
  it('forgets an undone check-in', () => {
    const p = party()
    const e = ev(p.id, 'entry', 1, T0)
    expect(partyState(p, [e, voidOf(e, T0 + MIN)]).entered).toBe(false)
  })
  it('flags a possible duplicate for review, and nothing else', () => {
    expect(partyState(party({ possibleDuplicateOf: 'x' }), []).needsReview).toBe(true)
    const p = party({ children: 1 })
    expect(partyState(p, [ev(p.id, 'entry', 1, T0), ev(p.id, 'entry', 1, T0 + MIN, { alumnus: 0, spouse: 0, kids: 1, parents: 0, siblings: 0 })]).needsReview).toBe(false)
  })
})

describe('liveEvents', () => {
  it('lists passes that were not undone, for one stage or all of them', () => {
    const p = party()
    const a = ev(p.id, 'security', 1, T0)
    const b = ev(p.id, 'entry', 1, T0 + MIN)
    const c = ev(p.id, 'dinner', 1, T0 + 2 * MIN)
    expect(liveEvents([a, b, c]).length).toBe(3)
    expect(liveEvents([a, b, c], 'entry')).toEqual([b])
    expect(liveEvents([a, b, c, voidOf(b, T0 + 3 * MIN)], 'entry')).toEqual([])
  })
})

describe('who came', () => {
  it('counts parents from the scan, never from the list', () => {
    const p = party({ spouse: 'no', children: 0 })
    expect(registeredKinds(p).parents).toBe(0)
    expect(eventKinds(ev(p.id, 'entry', 3, T0, { alumnus: 1, spouse: 0, kids: 0, parents: 2, siblings: 0 }), p)).toEqual({ alumnus: 1, spouse: 0, kids: 0, parents: 2, siblings: 0 })
    expect(eventKinds(ev(p.id, 'entry', 1, T0, { alumnus: 1 }), p).parents).toBe(0)
  })
  it('counts siblings from the scan, never from the list, and an older scan has none', () => {
    const p = party({ spouse: 'no', children: 0, parents: 1 })
    expect(registeredKinds(p).siblings).toBe(0)
    expect(eventKinds(ev(p.id, 'entry', 3, T0, { alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 2 }), p)).toEqual({ alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 2 })
    expect(eventKinds(ev(p.id, 'entry', 2, T0, { alumnus: 1, spouse: 0, kids: 0, parents: 1 }), p).siblings).toBe(0)
    const state = partyState(p, [ev(p.id, 'entry', 3, T0, { alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 2 })])
    expect(state.stages.entry).toMatchObject({ siblings: 2, heads: 3 })
    expect(state.headcount).toBe(3)
  })
  it('registers the alumnus, one spouse for yes or maybe, the kids, and what an admin added', () => {
    expect(registeredKinds(party({ spouse: 'maybe', children: 2 }))).toEqual({ alumnus: 1, spouse: 1, kids: 2, parents: 0, siblings: 0 })
    expect(registeredKinds(party({ spouse: 'no', children: 0, extraSpouse: 1, extraKids: 2 }))).toEqual({ alumnus: 1, spouse: 1, kids: 2, parents: 0, siblings: 0 })
  })
  it('splits a bare head count alumnus first, then spouse, then kids', () => {
    expect(splitHeads(1, { alumnus: 1, spouse: 1, kids: 2, parents: 0, siblings: 0 })).toEqual({ alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 0 })
    expect(splitHeads(3, { alumnus: 1, spouse: 1, kids: 2, parents: 0, siblings: 0 })).toEqual({ alumnus: 1, spouse: 1, kids: 1, parents: 0, siblings: 0 })
    expect(splitHeads(2, { alumnus: 1, spouse: 0, kids: 2, parents: 0, siblings: 0 })).toEqual({ alumnus: 1, spouse: 0, kids: 1, parents: 0, siblings: 0 })
  })
  it('reads a row saved before migration 14 from its head count', () => {
    const p = party({ spouse: 'yes', children: 2 })
    expect(eventKinds(ev(p.id, 'entry', 3, T0), p)).toEqual({ alumnus: 1, spouse: 1, kids: 1, parents: 0, siblings: 0 })
    expect(eventKinds(ev(p.id, 'entry', 1, T0, { alumnus: 0, spouse: 0, kids: 1, parents: 0, siblings: 0 }), p)).toEqual({ alumnus: 0, spouse: 0, kids: 1, parents: 0, siblings: 0 })
  })
})

describe('scans the server refused', () => {
  it('a refused scan does not count, and a refused undo does not undo', () => {
    const p = party({ spouse: 'no', children: 0 })
    const mine = ev(p.id, 'entry', 1, T0, { alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 0 })
    const other = ev(p.id, 'entry', 1, T0 + 1000, { alumnus: 1, spouse: 0, kids: 0, refused: 'The alumnus is already counted' })
    expect(partyState(p, [mine, other]).stages.entry.heads).toBe(1)
    const undo = voidOf(mine, T0 + 2000)
    expect(liveEvents([mine, { ...undo, refused: 'Undo window has passed' }]).map((e) => e.id)).toEqual([mine.id])
    expect(liveEvents([mine, undo])).toEqual([])
  })
})
