import { beforeEach, describe, expect, it } from 'vitest'
import { ev, MIN, party, resetIds, T0 } from '../test/fixtures.ts'
import { partyState } from './state.ts'
import { allowance, checkInView, describeKinds, previousStage, stagesOf, undoBlockedBy, whyNot } from './stage.ts'

beforeEach(resetIds)
const K = (alumnus: number, spouse: number, kids: number) => ({ alumnus, spouse, kids })

describe('stages', () => {
  it('runs Security first only where the campus has it', () => {
    expect(stagesOf(true)).toEqual(['security', 'entry', 'dinner'])
    expect(stagesOf(false)).toEqual(['entry', 'dinner'])
    expect(previousStage('entry', true)).toBe('security')
    expect(previousStage('entry', false)).toBeNull()
    expect(previousStage('dinner', false)).toBe('entry')
  })
})

describe('allowance', () => {
  const p = () => party({ spouse: 'yes', children: 2 })

  it('caps the first stage by the registered party', () => {
    const a = allowance(partyState(p(), []), 'entry', false)
    expect(a.cap).toEqual(K(1, 1, 2))
    expect(a.left).toEqual(K(1, 1, 2))
    expect(checkInView(a)).toBe('ready')
  })
  it('caps a stage by the one before it, and says who is still waiting', () => {
    const pt = p()
    const sec = ev(pt.id, 'security', 2, T0, { alumnus: 1, spouse: 0, kids: 1 })
    const a = allowance(partyState(pt, [sec]), 'entry', true)
    expect(a.cap).toEqual(K(1, 0, 1))
    expect(a.waiting).toEqual(K(0, 1, 1))
    expect(describeKinds(a.waiting)).toBe('spouse, 1 kid')
  })
  it('is blocked when the stage before has cleared nobody', () => {
    const pt = p()
    expect(checkInView(allowance(partyState(pt, []), 'entry', true))).toBe('blocked')
    expect(checkInView(allowance(partyState(pt, [ev(pt.id, 'entry', 1, T0, { alumnus: 1, spouse: 0, kids: 0 })]), 'dinner', false))).toBe('ready')
    expect(checkInView(allowance(partyState(pt, []), 'dinner', false))).toBe('blocked')
  })
  it('is done when everyone allowed is in, and ready again when more are cleared', () => {
    const pt = p()
    const sec = ev(pt.id, 'security', 1, T0, { alumnus: 1, spouse: 0, kids: 0 })
    const ent = ev(pt.id, 'entry', 1, T0 + MIN, { alumnus: 1, spouse: 0, kids: 0 })
    expect(checkInView(allowance(partyState(pt, [sec, ent]), 'entry', true))).toBe('done')
    const more = ev(pt.id, 'security', 1, T0 + 2 * MIN, { alumnus: 0, spouse: 1, kids: 0 })
    expect(checkInView(allowance(partyState(pt, [sec, ent, more]), 'entry', true))).toBe('ready')
  })
})

describe('whyNot', () => {
  it('accepts what is allowed and explains what is not', () => {
    const pt = party({ spouse: 'yes', children: 1 })
    const sec = ev(pt.id, 'security', 1, T0, { alumnus: 1, spouse: 0, kids: 0 })
    const a = allowance(partyState(pt, [sec]), 'entry', true)
    expect(whyNot(a, K(1, 0, 0))).toBeNull()
    expect(whyNot(a, K(1, 1, 0))).toBe('Not cleared by Security yet')
    expect(whyNot(a, K(0, 0, 0))).toBe('Choose who is checking in')
    const first = allowance(partyState(pt, []), 'entry', false)
    expect(whyNot(first, K(1, 1, 2))).toBe('More people than the pass allows')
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
