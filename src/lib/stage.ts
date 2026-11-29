import { eventKinds, headsOf, leftOf, NO_ONE, type Kinds, type PartyState } from './state.ts'
import type { Checkpoint, Party, ScanEvent } from './types.ts'

/** What each stage is called on screen. The codes stay (database and scans); only these words are shown. */
export const STAGE_LABEL: Record<Checkpoint, string> = { security: 'Security', entry: 'Event check-in', dinner: 'Dinner' }

/** The stages a campus runs, in order. Security exists at some campuses only. */
export const stagesOf = (securityStep: boolean): Checkpoint[] => (securityStep ? ['security', 'entry', 'dinner'] : ['entry', 'dinner'])

export const previousStage = (stage: Checkpoint, securityStep: boolean): Checkpoint | null =>
  stage === 'dinner' ? 'entry' : stage === 'entry' && securityStep ? 'security' : null

export const nextStage = (stage: Checkpoint): Checkpoint | null => (stage === 'security' ? 'entry' : stage === 'entry' ? 'dinner' : null)

const kindsOf = (k: Kinds): Kinds => ({ alumnus: k.alumnus, spouse: k.spouse, kids: k.kids })

/**
 * What one party may still do at one stage. A stage can count, of each kind, at most what the stage before counted
 * (the registered party at the first stage). The server enforces the same rule; this is the phone's copy of it.
 */
export interface Allowance {
  stage: Checkpoint
  /** The stage before, or null at a campus's first stage. */
  before: Checkpoint | null
  /** Most this stage may reach. */
  cap: Kinds
  /** Already counted here. */
  counted: Kinds
  /** Still allowed here now: cap minus counted. */
  left: Kinds
  /** Registered people the stage before has not cleared yet (empty at the first stage). */
  waiting: Kinds
}

export function allowance(state: PartyState, stage: Checkpoint, securityStep: boolean): Allowance {
  const before = previousStage(stage, securityStep)
  const cap = before ? kindsOf(state.stages[before]) : state.registered
  const counted = kindsOf(state.stages[stage])
  return { stage, before, cap, counted, left: leftOf(cap, counted), waiting: before ? leftOf(state.registered, cap) : NO_ONE }
}

/** ready: someone can be checked in now. done: everyone allowed has been. blocked: the stage before has not cleared anyone. */
export const checkInView = (a: Allowance): 'ready' | 'done' | 'blocked' => (headsOf(a.left) > 0 ? 'ready' : headsOf(a.counted) > 0 ? 'done' : 'blocked')

/** "alumnus, spouse, 2 kids" */
export function describeKinds(k: Kinds): string {
  const bits: string[] = []
  if (k.alumnus) bits.push('alumnus')
  if (k.spouse) bits.push(k.spouse === 1 ? 'spouse' : k.spouse + ' spouses')
  if (k.kids) bits.push(k.kids === 1 ? '1 kid' : k.kids + ' kids')
  return bits.join(', ')
}

/** Why a check-in of these people cannot be saved, in words for the volunteer; null when it can. */
export function whyNot(a: Allowance, who: Kinds): string | null {
  if (headsOf(who) <= 0) return 'Choose who is checking in'
  const over = (n: number, left: number) => n > left
  if (over(who.alumnus, a.left.alumnus) || over(who.spouse, a.left.spouse) || over(who.kids, a.left.kids)) {
    return a.before ? 'Not cleared by ' + STAGE_LABEL[a.before] + ' yet' : 'More people than the pass allows'
  }
  return null
}

/** The next stage that would be left holding more people than remain here if this scan were undone; null when the undo is fine. */
export function undoBlockedBy(state: PartyState, party: Party, event: ScanEvent): Checkpoint | null {
  const next = nextStage(event.checkpoint)
  if (!next) return null
  const k = eventKinds(event, party)
  const here = state.stages[event.checkpoint]
  const after = { alumnus: here.alumnus - k.alumnus, spouse: here.spouse - k.spouse, kids: here.kids - k.kids }
  const n = state.stages[next]
  return n.alumnus > after.alumnus || n.spouse > after.spouse || n.kids > after.kids ? next : null
}
