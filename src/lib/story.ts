import { stagesOf, type Steps } from './stage.ts'
import { headsOf, leftOf, type Kinds } from './state.ts'
import type { Row } from './stats.ts'

/** Plain-English views of the night, worked out from the roster on this phone. Pure, so the numbers are tested without a screen. */

/** The share of expected people the manager is aiming to have in. */
export const GOAL = 0.8

const KEYS = ['alumnus', 'spouse', 'kids', 'parents', 'siblings'] as const
/** People of each kind that "want" exceeds "got" by, added up: the ones still missing. A surplus in one kind never covers a shortfall in another. */
const short = (want: Kinds, got: Kinds) => KEYS.reduce((n, k) => n + Math.max(0, want[k] - got[k]), 0)
const hi = (a: Kinds, b: Kinds): Kinds => ({ alumnus: Math.max(a.alumnus, b.alumnus), spouse: Math.max(a.spouse, b.spouse), kids: Math.max(a.kids, b.kids), parents: Math.max(a.parents, b.parents), siblings: Math.max(a.siblings, b.siblings) })

export interface Person {
  id: string
  name: string
  n: number
}
export interface Lane {
  key: 'notYet' | 'verified' | 'atDoor' | 'inEvent' | 'atDinner'
  label: string
  /** People in this lane. */
  n: number
  /** Parties in this lane, biggest first. */
  who: Person[]
}

const byBig = (a: Person, b: Person) => b.n - a.n || a.name.localeCompare(b.name)

/** Where everyone is between the door and dinner, with a lane after each optional stage this campus runs. */
export function lanes(rows: Row[], steps: Steps): Lane[] {
  const make = (key: Lane['key'], label: string): Lane => ({ key, label, n: 0, who: [] })
  const out = { notYet: make('notYet', 'Not arrived yet'), verified: make('verified', 'Verified, not through Security'), atDoor: make('atDoor', 'Cleared Security, not in'), inEvent: make('inEvent', 'In the event'), atDinner: make('atDinner', 'At dinner') }
  for (const { party, st } of rows) {
    const ver = st.stages.verification.heads, sec = st.stages.security.heads, ent = st.stages.entry.heads, din = st.stages.dinner.heads
    const first = st.stages[stagesOf(steps)[0]!]
    const split: [Lane, number][] = [
      [out.notYet, short(st.registered, first)],
      [out.verified, steps.verificationStep ? Math.max(0, ver - sec) : 0],
      [out.atDoor, steps.securityStep ? Math.max(0, sec - ent) : 0],
      [out.inEvent, Math.max(0, ent - din)],
      [out.atDinner, din],
    ]
    for (const [lane, n] of split) {
      if (n <= 0) continue
      lane.n += n
      lane.who.push({ id: party.id, name: party.leadName, n })
    }
  }
  const all = [out.notYet, ...(steps.verificationStep ? [out.verified] : []), ...(steps.securityStep ? [out.atDoor] : []), out.inEvent, out.atDinner]
  for (const l of all) l.who.sort(byBig)
  return all
}

export interface Waterfall {
  registered: number
  notYet: number
  addedAtDoor: number
  walkIns: number
  here: number
}

/**
 * Plan to reality, for people through Event check-in. Registered ahead counts the guest-list parties only. For each kind (alumni,
 * spouses, kids, parents, siblings) a party is either short or over what was registered, so a missing spouse is not hidden by an extra kid.
 * Registered - not yet + added + walk-ins = here.
 */
export function waterfall(rows: Row[]): Waterfall {
  const w: Waterfall = { registered: 0, notYet: 0, addedAtDoor: 0, walkIns: 0, here: 0 }
  for (const { party, st } of rows) {
    const got = st.stages.entry
    w.here += got.heads
    if (party.source === 'onspot') {
      w.walkIns += got.heads
      continue
    }
    w.registered += headsOf(st.registered)
    w.notYet += short(st.registered, got)
    w.addedAtDoor += short(got, st.registered)
  }
  return w
}

export interface Plates {
  atDinner: number
  /** Everyone who has arrived (at Event check-in), whether or not they are eating yet. */
  arrived: number
  /** Arrived but not yet at dinner: who could still sit down. */
  toGo: number
  worst: number
}

/** For the caterer: eating now, arrived, still to come to dinner, and the most there could be (the list, or more where people were added). */
export function plates(rows: Row[]): Plates {
  const p: Plates = { atDinner: 0, arrived: 0, toGo: 0, worst: 0 }
  for (const { st } of rows) {
    p.atDinner += st.stages.dinner.heads
    p.arrived += st.stages.entry.heads
    p.toGo += headsOf(leftOf(st.stages.entry, st.stages.dinner))
    p.worst += headsOf(hi(st.registered, st.stages.entry))
  }
  return p
}

export interface Meal {
  /** Eating now, and the most there could be. */
  now: number
  worst: number
}

/** Plates split into adult and kids' meals. Adults are alumni, spouses, parents and siblings. */
export function meals(rows: Row[]): { adults: Meal; kids: Meal } {
  const out = { adults: { now: 0, worst: 0 }, kids: { now: 0, worst: 0 } }
  for (const { st } of rows) {
    const d = st.stages.dinner
    const top = hi(st.registered, st.stages.entry)
    out.adults.now += d.alumnus + d.spouse + d.parents + d.siblings
    out.kids.now += d.kids
    out.adults.worst += top.alumnus + top.spouse + top.parents + top.siblings
    out.kids.worst += top.kids
  }
  return out
}
