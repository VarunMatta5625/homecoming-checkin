import type { Campus } from './campus.ts'
import { DOOR_LIMITS } from './config.ts'
import { eventKinds, headsOf, leftOf, NO_ONE, STAGES, type Kinds, type PartyState } from './state.ts'
import { hasRole, type Checkpoint, type Party, type ScanEvent, type Session } from './types.ts'

/** What each stage is called on screen. The codes stay (database and scans); only these words are shown. */
export const STAGE_LABEL: Record<Checkpoint, string> = { verification: 'Verification', security: 'Security', entry: 'Event check-in', dinner: 'Dinner' }

/** What a guest is called once through each stage, and before: Search chips and filter. */
export const STAGE_STATE: Record<Checkpoint, { done: string; todo: string }> = {
  verification: { done: 'Verified', todo: 'Not verified' },
  security: { done: 'Through Security', todo: 'Not through Security' },
  entry: { done: 'Arrived', todo: 'Not arrived' },
  dinner: { done: 'At dinner', todo: 'Not at dinner' },
}

/** Which of the optional stages a campus runs. */
export type Steps = Pick<Campus, 'verificationStep' | 'securityStep'>

/** The stages a campus runs, in order. Verification and Security exist at some campuses only. */
export const stagesOf = (steps: Steps): Checkpoint[] => STAGES.filter((cp) => (cp !== 'verification' || steps.verificationStep) && (cp !== 'security' || steps.securityStep))

/** The stage that caps this one at this campus, or null where this is the first. */
export const previousStage = (stage: Checkpoint, steps: Steps): Checkpoint | null => {
  const run = stagesOf(steps)
  return run[run.indexOf(stage) - 1] ?? null
}

export const nextStage = (stage: Checkpoint): Checkpoint | null => STAGES[STAGES.indexOf(stage) + 1] ?? null

const kindsOf = (k: Kinds): Kinds => ({ alumnus: k.alumnus, spouse: k.spouse, kids: k.kids, parents: k.parents, siblings: k.siblings })

/** Most spouses, kids, parents and siblings this person may count at a campus's first stage. Admins and devs get the large limit. */
export interface DoorLimit {
  spouse: number
  kids: number
  parents: number
  siblings: number
}
export const doorLimitOf = (session: Session | null): DoorLimit => (hasRole(session, 'admin') ? DOOR_LIMITS.admin : DOOR_LIMITS.volunteer)

/**
 * What one party may still do at one stage. A stage can count, of each kind, at most what the stage before counted
 * (the registered party at the first stage, where a spouse, kids, parents and siblings may also be added at the door up to the
 * person's limit). The server enforces the same rule; this is the phone's copy of it.
 */
export interface Allowance {
  stage: Checkpoint
  /** The stage before, or null at a campus's first stage. */
  before: Checkpoint | null
  /** The party as registered: alumnus, spouse, kids and parents on the guest list. */
  registered: Kinds
  /** Most this stage may reach. At the first stage a spouse, kids, parents and siblings can go above the list, up to the person's limit. */
  cap: Kinds
  /** Already counted here. */
  counted: Kinds
  /** Still allowed here now: cap minus counted. This is how far a stepper can go. */
  left: Kinds
  /** Still expected here: what the list (first stage) or the stage before allows, minus counted. Starts the steppers. */
  due: Kinds
  /** Registered people the stage before has not cleared yet (empty at the first stage). */
  waiting: Kinds
}

export function allowance(state: PartyState, stage: Checkpoint, steps: Steps, limit: DoorLimit = DOOR_LIMITS.volunteer): Allowance {
  const before = previousStage(stage, steps)
  const base = before ? kindsOf(state.stages[before]) : state.registered
  const cap = before ? base : { ...base, spouse: Math.max(base.spouse, limit.spouse), kids: Math.max(base.kids, limit.kids), parents: Math.max(base.parents, limit.parents), siblings: Math.max(base.siblings, limit.siblings) }
  const counted = kindsOf(state.stages[stage])
  return { stage, before, registered: state.registered, cap, counted, left: leftOf(cap, counted), due: leftOf(base, counted), waiting: before ? leftOf(state.registered, base) : NO_ONE }
}

/** ready: someone expected can be checked in now. done: everyone expected has been. blocked: the stage before has not cleared anyone. */
export const checkInView = (a: Allowance): 'ready' | 'done' | 'blocked' => (headsOf(a.due) > 0 ? 'ready' : headsOf(a.counted) > 0 ? 'done' : 'blocked')

/** Does this check-in put a spouse, kids, parents or siblings above the guest list? Only the first stage can; everyone but an admin then gives a reason. */
export const aboveList = (a: Allowance, who: Kinds): boolean => !a.before && ((who.spouse > 0 && a.counted.spouse + who.spouse > a.registered.spouse) || (who.kids > 0 && a.counted.kids + who.kids > a.registered.kids) || (who.parents > 0 && a.counted.parents + who.parents > a.registered.parents) || (who.siblings > 0 && a.counted.siblings + who.siblings > a.registered.siblings))

/** "alumnus, spouse, 2 kids, 1 parent, 2 siblings" */
export function describeKinds(k: Kinds): string {
  const bits: string[] = []
  if (k.alumnus) bits.push('alumnus')
  if (k.spouse) bits.push(k.spouse === 1 ? 'spouse' : k.spouse + ' spouses')
  if (k.kids) bits.push(k.kids === 1 ? '1 kid' : k.kids + ' kids')
  if (k.parents) bits.push(k.parents === 1 ? '1 parent' : k.parents + ' parents')
  if (k.siblings) bits.push(k.siblings === 1 ? '1 sibling' : k.siblings + ' siblings')
  return bits.join(', ')
}

/** The same, with kids, parents and siblings named even when there are none: "alumnus, spouse, kids 0, parents 0, siblings 0". */
export function describeAll(k: Kinds): string {
  const bits = [k.alumnus ? 'alumnus' : '', k.spouse ? (k.spouse === 1 ? 'spouse' : k.spouse + ' spouses') : '', 'kids ' + k.kids, 'parents ' + k.parents, 'siblings ' + k.siblings]
  return bits.filter(Boolean).join(', ')
}

/** Why a check-in of these people cannot be saved, in words for the volunteer; null when it can. */
export function whyNot(a: Allowance, who: Kinds): string | null {
  if (headsOf(who) <= 0) return 'Choose who is checking in'
  const over = (n: number, left: number) => n > left
  if (over(who.alumnus, a.left.alumnus) || over(who.spouse, a.left.spouse) || over(who.kids, a.left.kids) || over(who.parents, a.left.parents) || over(who.siblings, a.left.siblings)) {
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
  const after = { alumnus: here.alumnus - k.alumnus, spouse: here.spouse - k.spouse, kids: here.kids - k.kids, parents: here.parents - k.parents, siblings: here.siblings - k.siblings }
  const n = state.stages[next]
  return n.alumnus > after.alumnus || n.spouse > after.spouse || n.kids > after.kids || n.parents > after.parents || n.siblings > after.siblings ? next : null
}
