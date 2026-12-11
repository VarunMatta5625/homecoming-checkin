import { beforeEach, describe, expect, it } from 'vitest'
import { ev, party, resetIds, T0 } from '../test/fixtures.ts'
import { partyState } from './state.ts'
import { lanes, meals, plates, waterfall } from './story.ts'
import type { Row } from './stats.ts'
import type { Party, ScanEvent } from './types.ts'

beforeEach(resetIds)
const NONE = { verificationStep: false, securityStep: false }
const SEC = { verificationStep: false, securityStep: true }
const row = (p: Party, events: ScanEvent[] = []): Row => ({ party: p, st: partyState(p, events) })
const K = (alumnus: number, spouse: number, kids: number, parents = 0, siblings = 0) => ({ alumnus, spouse, kids, parents, siblings })

describe('lanes', () => {
  it('puts each person in one lane between the door and dinner', () => {
    const a = party({ spouse: 'yes', children: 1 }) // 3 registered
    const b = party({ spouse: 'no', children: 0 }) // 1 registered, nothing yet
    const ent = ev(a.id, 'entry', 2, T0, K(1, 1, 0))
    const din = ev(a.id, 'dinner', 1, T0 + 1, K(1, 0, 0))
    const l = lanes([row(a, [ent, din]), row(b)], NONE)
    expect(l.map((x) => [x.key, x.n])).toEqual([['notYet', 2], ['inEvent', 1], ['atDinner', 1]])
    expect(l[0]!.who.map((w) => w.n)).toEqual([1, 1])
  })
  it('adds a lane for people cleared by Security and not yet through Event check-in', () => {
    const a = party({ spouse: 'yes', children: 0 })
    const sec = ev(a.id, 'security', 2, T0, K(1, 1, 0))
    const ent = ev(a.id, 'entry', 1, T0 + 1, K(1, 0, 0))
    const l = lanes([row(a, [sec, ent])], SEC)
    expect(l.map((x) => [x.key, x.n])).toEqual([['notYet', 0], ['atDoor', 1], ['inEvent', 1], ['atDinner', 0]])
  })
  it('adds a lane for people verified and not yet through Security', () => {
    const a = party({ spouse: 'yes', children: 0 })
    const ver = ev(a.id, 'verification', 2, T0, K(1, 1, 0))
    const sec = ev(a.id, 'security', 1, T0 + 1, K(1, 0, 0))
    const l = lanes([row(a, [ver, sec])], { verificationStep: true, securityStep: true })
    expect(l.map((x) => [x.key, x.n])).toEqual([['notYet', 0], ['verified', 1], ['atDoor', 1], ['inEvent', 0], ['atDinner', 0]])
  })
  it('still counts a missing spouse as not here when an extra kid came', () => {
    const a = party({ spouse: 'yes', children: 0 }) // registered: alumnus + spouse
    const l = lanes([row(a, [ev(a.id, 'entry', 2, T0, K(1, 0, 1))])], NONE)
    expect(l.find((x) => x.key === 'notYet')!.n).toBe(1)
  })
})

describe('waterfall', () => {
  it('adds up: registered, minus not here, plus door additions, plus walk-ins, equals in', () => {
    const a = party({ spouse: 'yes', children: 0 }) // 2 registered, 1 comes
    const b = party({ children: 1 }) // 2 registered, 3 come: one added at the door
    const w1 = { ...party({ children: 0 }), source: 'onspot' as const } // walk-in, 1 comes
    const w = waterfall([
      row(a, [ev(a.id, 'entry', 1, T0, K(1, 0, 0))]),
      row(b, [ev(b.id, 'entry', 3, T0, K(1, 0, 2))]),
      row(w1, [ev(w1.id, 'entry', 1, T0, K(1, 0, 0))]),
    ])
    expect(w).toEqual({ registered: 4, notYet: 1, addedAtDoor: 1, walkIns: 1, here: 5 })
    expect(w.registered - w.notYet + w.addedAtDoor + w.walkIns).toBe(w.here)
  })
  it('does not let an extra kid hide a spouse who has not come', () => {
    const a = party({ spouse: 'yes', children: 0 }) // alumnus + spouse registered
    const w = waterfall([row(a, [ev(a.id, 'entry', 2, T0, K(1, 0, 1))])]) // alumnus + one kid came
    expect(w).toEqual({ registered: 2, notYet: 1, addedAtDoor: 1, walkIns: 0, here: 2 })
  })
  it('is empty before anyone is in', () => {
    expect(waterfall([row(party({ children: 2 }))])).toEqual({ registered: 3, notYet: 3, addedAtDoor: 0, walkIns: 0, here: 0 })
  })
})

describe('plates and meals', () => {
  it('gives eating now, arrived, still to come to dinner, and the most there could be, counting an added kid on top of a spouse who may still come', () => {
    const a = party({ spouse: 'yes', children: 0 })
    const p = plates([row(a, [ev(a.id, 'entry', 2, T0, K(1, 0, 1)), ev(a.id, 'dinner', 1, T0 + 1, K(1, 0, 0))])])
    expect(p).toEqual({ atDinner: 1, arrived: 2, toGo: 1, worst: 3 })
  })
  it('splits adults (alumni, spouses, parents) from kids', () => {
    const a = party({ spouse: 'yes', children: 2, parents: 1 })
    const m = meals([row(a, [ev(a.id, 'entry', 4, T0, K(1, 1, 1, 1)), ev(a.id, 'dinner', 2, T0 + 1, K(1, 0, 1, 0))])])
    expect(m.adults).toEqual({ now: 1, worst: 3 })
    expect(m.kids).toEqual({ now: 1, worst: 2 })
  })
})
