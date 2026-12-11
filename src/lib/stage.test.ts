import { beforeEach, describe, expect, it } from 'vitest'
import { ev, MIN, party, resetIds, T0 } from '../test/fixtures.ts'
import { DOOR_LIMITS } from './config.ts'
import { partyState } from './state.ts'
import { aboveList, allowance, checkInView, describeAll, describeKinds, doorLimitOf, previousStage, stagesOf, undoBlockedBy, whyNot } from './stage.ts'

beforeEach(resetIds)
const NONE = { verificationStep: false, securityStep: false }
const SEC = { verificationStep: false, securityStep: true }
const VER = { verificationStep: true, securityStep: true }
const K = (alumnus: number, spouse: number, kids: number, parents = 0, siblings = 0) => ({ alumnus, spouse, kids, parents, siblings })

describe('stages', () => {
  it('runs Security first only where the campus has it', () => {
    expect(stagesOf(SEC)).toEqual(['security', 'entry', 'dinner'])
    expect(stagesOf(NONE)).toEqual(['entry', 'dinner'])
    expect(previousStage('entry', SEC)).toBe('security')
    expect(previousStage('entry', NONE)).toBeNull()
    expect(previousStage('dinner', NONE)).toBe('entry')
  })
})

describe('verification (Bengaluru)', () => {
  it('runs before Security and caps it', () => {
    expect(stagesOf(VER)).toEqual(['verification', 'security', 'entry', 'dinner'])
    expect(previousStage('security', VER)).toBe('verification')
    expect(previousStage('security', SEC)).toBeNull()
    const pt = party({ spouse: 'yes', children: 2 })
    expect(checkInView(allowance(partyState(pt, []), 'security', VER))).toBe('blocked')
    const ver = ev(pt.id, 'verification', 3, T0, { alumnus: 1, spouse: 1, kids: 1 })
    const a = allowance(partyState(pt, [ver]), 'security', VER)
    expect(a.cap).toEqual(K(1, 1, 1))
    expect(whyNot(a, K(1, 1, 2))).toBe('Not cleared by Verification yet')
  })
  it('is where additions at the door happen', () => {
    const pt = party({ spouse: 'no', children: 0 })
    expect(allowance(partyState(pt, []), 'verification', VER).left).toEqual(K(1, 1, 3, 2, 3))
  })
  it('cannot be undone while Security still counts those people', () => {
    const pt = party()
    const ver = ev(pt.id, 'verification', 1, T0, { alumnus: 1, spouse: 0, kids: 0 })
    const sec = ev(pt.id, 'security', 1, T0 + MIN, { alumnus: 1, spouse: 0, kids: 0 })
    expect(undoBlockedBy(partyState(pt, [ver, sec]), pt, ver)).toBe('security')
    expect(undoBlockedBy(partyState(pt, [ver]), pt, ver)).toBeNull()
  })
})

describe('allowance', () => {
  const p = () => party({ spouse: 'yes', children: 2 })

  it('caps the first stage by the list for alumnus and spouse, and by the door limit for kids and parents', () => {
    const a = allowance(partyState(p(), []), 'entry', NONE)
    expect(a.cap).toEqual(K(1, 1, 3, 2, 3))
    expect(a.left).toEqual(K(1, 1, 3, 2, 3))
    expect(a.due).toEqual(K(1, 1, 2, 0))
    expect(checkInView(a)).toBe('ready')
  })
  it('gives an admin up to 50 kids, 50 parents and 50 siblings', () => {
    const a = allowance(partyState(p(), []), 'entry', NONE, { spouse: 1, kids: 50, parents: 50, siblings: 50 })
    expect(a.left).toEqual(K(1, 1, 50, 50, 50))
    expect(a.due).toEqual(K(1, 1, 2, 0))
  })
  it('lets a volunteer count up to 3 siblings, always above the list, and an admin 50', () => {
    const vol = allowance(partyState(p(), []), 'entry', NONE)
    expect(vol.registered.siblings).toBe(0)
    expect(vol.due.siblings).toBe(0)
    expect(vol.left.siblings).toBe(3)
    expect(aboveList(vol, K(0, 0, 0, 0, 1))).toBe(true)
    expect(whyNot(vol, K(0, 0, 0, 0, 3))).toBeNull()
    expect(whyNot(vol, K(0, 0, 0, 0, 4))).toBe('More people than the pass allows')
    expect(allowance(partyState(p(), []), 'entry', NONE, DOOR_LIMITS.admin).left.siblings).toBe(50)
  })
  it('does not let a later stage count more siblings than the stage before, and blocks an undo that would leave it short', () => {
    const pt = p()
    const ent = ev(pt.id, 'entry', 3, T0, { alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 2 })
    const din = allowance(partyState(pt, [ent]), 'dinner', NONE)
    expect(din.left.siblings).toBe(2)
    expect(whyNot(din, K(0, 0, 0, 0, 3))).toBe('Not cleared by Event check-in yet')
    const dEv = ev(pt.id, 'dinner', 2, T0 + 1, { alumnus: 0, spouse: 0, kids: 0, parents: 0, siblings: 2 })
    expect(undoBlockedBy(partyState(pt, [ent, dEv]), pt, ent)).toBe('dinner')
  })
  it('words siblings in the lists', () => {
    expect(describeKinds(K(1, 0, 0, 0, 1))).toBe('alumnus, 1 sibling')
    expect(describeKinds(K(1, 0, 2, 1, 3))).toBe('alumnus, 2 kids, 1 parent, 3 siblings')
  })
  it('keeps a registered number above the limit', () => {
    const a = allowance(partyState(party({ children: 6 }), []), 'entry', NONE)
    expect(a.left.kids).toBe(6)
  })
  it('stays done once the expected people are in, but still has room for a spouse, kids and parents', () => {
    const pt = party({ children: 1 })
    const a = allowance(partyState(pt, [ev(pt.id, 'entry', 2, T0, { alumnus: 1, spouse: 0, kids: 1, parents: 0, siblings: 0 })]), 'entry', NONE)
    expect(checkInView(a)).toBe('done')
    expect(a.left).toEqual(K(0, 1, 2, 2, 3))
  })
  it('does not let a later stage go above the stage before, parents included', () => {
    const pt = party({ children: 0 })
    const ent = ev(pt.id, 'entry', 3, T0, { alumnus: 1, spouse: 0, kids: 0, parents: 2, siblings: 0 })
    const a = allowance(partyState(pt, [ent]), 'dinner', NONE, { spouse: 1, kids: 50, parents: 50, siblings: 50 })
    expect(a.cap).toEqual(K(1, 0, 0, 2))
    expect(a.left).toEqual(K(1, 0, 0, 2))
  })
  it('knows which door limit a person gets', () => {
    expect(doorLimitOf({ actorId: 'a', email: 'a@b.co', name: 'A', role: 'volunteer' })).toEqual({ spouse: 1, kids: 3, parents: 2, siblings: 3 })
    expect(doorLimitOf({ actorId: 'a', email: 'a@b.co', name: 'A', role: 'staff' })).toEqual({ spouse: 1, kids: 3, parents: 2, siblings: 3 })
    expect(doorLimitOf({ actorId: 'a', email: 'a@b.co', name: 'A', role: 'admin' })).toEqual({ spouse: 1, kids: 50, parents: 50, siblings: 50 })
    expect(doorLimitOf({ actorId: 'a', email: 'a@b.co', name: 'A', role: 'dev' })).toEqual({ spouse: 1, kids: 50, parents: 50, siblings: 50 })
  })
  it('lets a guest with no spouse on the list bring one, as a single spouse above the list', () => {
    const a = allowance(partyState(party({ spouse: 'no' }), []), 'entry', NONE)
    expect(a.cap.spouse).toBe(1)
    expect(a.left.spouse).toBe(1)
    expect(a.due.spouse).toBe(0)
    expect(aboveList(a, K(1, 1, 0, 0))).toBe(true)
    expect(whyNot(a, K(1, 1, 0, 0))).toBeNull()
    expect(whyNot(allowance(partyState(party({ spouse: 'no' }), [ev('x', 'entry', 1, T0, { alumnus: 0, spouse: 1, kids: 0, parents: 0, siblings: 0 })]), 'entry', NONE), K(0, 1, 0, 0))).not.toBeNull()
  })
  it('does not call a registered spouse above the list, and a later stage cannot add a spouse the stage before did not count', () => {
    const a = allowance(partyState(party({ spouse: 'yes' }), []), 'entry', NONE)
    expect(aboveList(a, K(1, 1, 0, 0))).toBe(false)
    const later = allowance(partyState(party({ spouse: 'no' }), [ev('x', 'entry', 1, T0, { alumnus: 1, spouse: 0, kids: 0, parents: 0, siblings: 0 })]), 'dinner', NONE)
    expect(later.cap.spouse).toBe(0)
  })
  it('says when a check-in goes above the list', () => {
    const a = allowance(partyState(party({ children: 1 }), []), 'entry', NONE)
    expect(aboveList(a, K(1, 0, 1, 0))).toBe(false)
    expect(aboveList(a, K(1, 0, 2, 0))).toBe(true)
    expect(aboveList(a, K(1, 0, 0, 1))).toBe(true)
    const later = allowance(partyState(party(), [ev('x', 'entry', 1, T0, { alumnus: 1, spouse: 0, kids: 0, parents: 1, siblings: 0 })]), 'dinner', NONE)
    expect(aboveList(later, K(0, 0, 0, 1))).toBe(false)
  })
  it('counts parents on the list as registered: no reason up to the list, a reason above it, 2 in all for a volunteer', () => {
    const pt = party({ parents: 1 })
    const a = allowance(partyState(pt, []), 'entry', NONE)
    expect(a.registered.parents).toBe(1)
    expect(a.due.parents).toBe(1)
    expect(a.left.parents).toBe(2)
    expect(aboveList(a, K(1, 0, 0, 1))).toBe(false)
    expect(aboveList(a, K(1, 0, 0, 2))).toBe(true)
    expect(allowance(partyState(party({ parents: 2 }), []), 'entry', NONE).left.parents).toBe(2)
  })
  it('names kids and parents even when there are none', () => {
    expect(describeAll(K(1, 0, 0, 0))).toBe('alumnus, kids 0, parents 0, siblings 0')
    expect(describeAll(K(1, 1, 2, 1))).toBe('alumnus, spouse, kids 2, parents 1, siblings 0')
    expect(describeKinds(K(1, 0, 2, 2))).toBe('alumnus, 2 kids, 2 parents')
  })
  it('caps a stage by the one before it, and says who is still waiting', () => {
    const pt = p()
    const sec = ev(pt.id, 'security', 2, T0, { alumnus: 1, spouse: 0, kids: 1 })
    const a = allowance(partyState(pt, [sec]), 'entry', SEC)
    expect(a.cap).toEqual(K(1, 0, 1))
    expect(a.waiting).toEqual(K(0, 1, 1))
    expect(describeKinds(a.waiting)).toBe('spouse, 1 kid')
  })
  it('is blocked when the stage before has cleared nobody', () => {
    const pt = p()
    expect(checkInView(allowance(partyState(pt, []), 'entry', SEC))).toBe('blocked')
    expect(checkInView(allowance(partyState(pt, [ev(pt.id, 'entry', 1, T0, { alumnus: 1, spouse: 0, kids: 0 })]), 'dinner', NONE))).toBe('ready')
    expect(checkInView(allowance(partyState(pt, []), 'dinner', NONE))).toBe('blocked')
  })
  it('is done when everyone allowed is in, and ready again when more are cleared', () => {
    const pt = p()
    const sec = ev(pt.id, 'security', 1, T0, { alumnus: 1, spouse: 0, kids: 0 })
    const ent = ev(pt.id, 'entry', 1, T0 + MIN, { alumnus: 1, spouse: 0, kids: 0 })
    expect(checkInView(allowance(partyState(pt, [sec, ent]), 'entry', SEC))).toBe('done')
    const more = ev(pt.id, 'security', 1, T0 + 2 * MIN, { alumnus: 0, spouse: 1, kids: 0 })
    expect(checkInView(allowance(partyState(pt, [sec, ent, more]), 'entry', SEC))).toBe('ready')
  })
})

describe('whyNot', () => {
  it('accepts what is allowed and explains what is not', () => {
    const pt = party({ spouse: 'yes', children: 1 })
    const sec = ev(pt.id, 'security', 1, T0, { alumnus: 1, spouse: 0, kids: 0 })
    const a = allowance(partyState(pt, [sec]), 'entry', SEC)
    expect(whyNot(a, K(1, 0, 0))).toBeNull()
    expect(whyNot(a, K(1, 1, 0))).toBe('Not cleared by Security yet')
    expect(whyNot(a, K(0, 0, 0))).toBe('Choose who is checking in')
    const first = allowance(partyState(pt, []), 'entry', NONE)
    expect(whyNot(first, K(1, 1, 2))).toBeNull()
    expect(whyNot(first, K(1, 1, 5))).toBe('More people than the pass allows')
    expect(whyNot(first, K(1, 0, 0, 4))).toBe('More people than the pass allows')
  })
})

describe('undoBlockedBy', () => {
  it('refuses to undo a stage while the next one still counts those people', () => {
    const pt = party({ children: 1 })
    const ent = ev(pt.id, 'entry', 1, T0, { alumnus: 1, spouse: 0, kids: 0 })
    const din = ev(pt.id, 'dinner', 1, T0 + MIN, { alumnus: 1, spouse: 0, kids: 0 })
    const s = partyState(pt, [ent, din])
    expect(undoBlockedBy(s, pt, ent)).toBe('dinner')
    expect(undoBlockedBy(s, pt, din)).toBeNull()
  })
  it('allows an undo that leaves the next stage covered', () => {
    const pt = party({ children: 2 })
    const a = ev(pt.id, 'entry', 2, T0, { alumnus: 1, spouse: 0, kids: 1 })
    const b = ev(pt.id, 'entry', 1, T0 + MIN, { alumnus: 0, spouse: 0, kids: 1 })
    const din = ev(pt.id, 'dinner', 1, T0 + 2 * MIN, { alumnus: 1, spouse: 0, kids: 0 })
    expect(undoBlockedBy(partyState(pt, [a, b, din]), pt, b)).toBeNull()
  })
})
