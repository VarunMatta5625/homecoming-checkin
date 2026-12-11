import type { Checkpoint, Party, ScanEvent } from './types.ts'

/** Who came: the alumnus (0 or 1), spouses, kids, and the alumnus's parents and siblings. Every stage records its own. */
export interface Kinds {
  alumnus: number
  spouse: number
  kids: number
  parents: number
  siblings: number
}
export const NO_ONE: Kinds = { alumnus: 0, spouse: 0, kids: 0, parents: 0, siblings: 0 }
export const headsOf = (k: Kinds) => k.alumnus + k.spouse + k.kids + k.parents + k.siblings
export const addKinds = (a: Kinds, b: Kinds): Kinds => ({ alumnus: a.alumnus + b.alumnus, spouse: a.spouse + b.spouse, kids: a.kids + b.kids, parents: a.parents + b.parents, siblings: a.siblings + b.siblings })
/** Never below zero: what is left of a cap after what has been used. */
export const leftOf = (cap: Kinds, used: Kinds): Kinds => ({
  alumnus: Math.max(0, cap.alumnus - used.alumnus),
  spouse: Math.max(0, cap.spouse - used.spouse),
  kids: Math.max(0, cap.kids - used.kids),
  parents: Math.max(0, cap.parents - used.parents),
  siblings: Math.max(0, cap.siblings - used.siblings),
})

/** The party as registered: the alumnus, a spouse if the guest list says yes or maybe, the kids, plus whatever an admin added. Parents are on the guest list too (0 to 2); siblings never are. */
export const registeredKinds = (p: Party): Kinds => ({ alumnus: 1, spouse: (p.spouse === 'no' ? 0 : 1) + p.extraSpouse, kids: p.children + p.extraKids, parents: p.parents, siblings: 0 })

/** A head count with no breakdown (an older phone, an old row): alumnus first, then spouse, then kids. Same rule as the server. */
export function splitHeads(heads: number, cap: Kinds): Kinds {
  const alumnus = Math.min(1, heads)
  const spouse = Math.min(cap.spouse, heads - alumnus)
  return { alumnus, spouse, kids: heads - alumnus - spouse, parents: 0, siblings: 0 }
}

/** Who one scan counted. Rows saved before migration 14 have only qty. */
export function eventKinds(e: ScanEvent, party: Party): Kinds {
  if (e.alumnus != null || e.spouse != null || e.kids != null || e.parents != null || e.siblings != null) return { alumnus: e.alumnus ?? 0, spouse: e.spouse ?? 0, kids: e.kids ?? 0, parents: e.parents ?? 0, siblings: e.siblings ?? 0 }
  return splitHeads(e.qty, registeredKinds(party))
}

/** One stage's live total for one party. */
export interface StageTotal extends Kinds {
  heads: number
  /** Earliest live scan at this stage. */
  firstAt: number | null
  firstCounter: string | null
  firstBy: string | null
  /** Heads counted at each counter (a party can come in parts, at different counters). */
  byCounter: Record<string, number>
}

export interface PartyState {
  partyId: string
  /** People on the pass: the most the first stage can check in. */
  entitled: number
  registered: Kinds
  /** Live totals by stage. */
  stages: Record<Checkpoint, StageTotal>
  /** Event check-in ('entry'): arrived. Kept as it was before stages existed. */
  entered: boolean
  enteredAt: number | null
  headcount: number | null
  needsReview: boolean
}

/** Every stage there is, in running order. A campus runs some of them: see stagesOf(). */
export const STAGES: Checkpoint[] = ['verification', 'security', 'entry', 'dinner']

/**
 * Derived state, never stored (invariant 5). Mirrors the SQL view party_state: a stage's total is the sum of its passes
 * that were not voided, by kind. A party can come in parts, so there is no "first entry wins".
 */
export function partyState(party: Party, events: ScanEvent[]): PartyState {
  const stages = {} as Record<Checkpoint, StageTotal>
  for (const cp of STAGES) {
    const live = liveEvents(events, cp).sort((a, b) => a.clientAt - b.clientAt || (a.receivedAt ?? Infinity) - (b.receivedAt ?? Infinity))
    const sum = live.reduce((t, e) => addKinds(t, eventKinds(e, party)), NO_ONE)
    const first = live[0]
    const byCounter: Record<string, number> = {}
    for (const e of live) byCounter[e.counter] = (byCounter[e.counter] ?? 0) + headsOf(eventKinds(e, party))
    stages[cp] = { ...sum, heads: headsOf(sum), firstAt: first?.clientAt ?? null, firstCounter: first?.counter ?? null, firstBy: first?.actorName ?? null, byCounter }
  }
  const entry = stages.entry
  return {
    partyId: party.id,
    entitled: party.partySize,
    registered: registeredKinds(party),
    stages,
    entered: entry.heads > 0,
    enteredAt: entry.firstAt,
    headcount: entry.heads > 0 ? entry.heads : null,
    needsReview: party.possibleDuplicateOf !== null,
  }
}

/** Scans that count: passes that have not been voided (one stage, or every stage). What the server refused counts for nothing, a refused undo included. */
export function liveEvents(events: ScanEvent[], checkpoint?: Checkpoint): ScanEvent[] {
  const voided = new Set<string>()
  for (const e of events) if (e.action === 'void' && e.voidsEventId && !e.refused) voided.add(e.voidsEventId)
  return events.filter((e) => e.action === 'pass' && !e.refused && (!checkpoint || e.checkpoint === checkpoint) && !voided.has(e.id))
}

export function groupByParty(events: ScanEvent[]): Map<string, ScanEvent[]> {
  const m = new Map<string, ScanEvent[]>()
  for (const e of events) {
    const list = m.get(e.partyId)
    if (list) list.push(e)
    else m.set(e.partyId, [e])
  }
  return m
}
