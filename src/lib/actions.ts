import { backend } from '../backend/index.ts'
import { db, clearLocalData, finishWipe } from './db.ts'
import { mobileDigits } from './format.ts'
import { newId, newPassCode, newQrToken } from './ids.ts'
import { prefs } from './prefs.ts'
import { kickSync, net, nextStamp } from './sync.ts'
import type { Method, Parking, Party, PartyContact, ScanEvent, Session, Ynm } from './types.ts'
import { getCampus } from './campus.ts'
import { BUILTIN_COUNTERS } from './config.ts'
import { countersStore, stageOfCounter } from './counters.ts'
import { aboveList, allowance, doorLimitOf, undoBlockedBy, STAGE_LABEL, whyNot } from './stage.ts'
import { headsOf, liveEvents, partyState, registeredKinds, splitHeads, type Kinds } from './state.ts'
import type { Checkpoint } from './types.ts'
import { hasRole, isViewer } from './types.ts'
import { hasDetails, type GuestDetails } from './details.ts'

/** "Rahul Teja" -> "Rahul T." */
export function shortName(name: string) {
  const [first, ...rest] = name.trim().split(/\s+/)
  const last = rest[rest.length - 1]
  return !last || last.endsWith('.') ? name : first + ' ' + last[0]!.toUpperCase() + '.'
}

function ctx() {
  const p = prefs.get()
  if (!p.session || !p.counter) throw new Error('This phone is not set up yet')
  return { actorId: p.session.actorId, actorName: shortName(p.session.name), counter: p.counter, deviceId: p.deviceId }
}

type NewEvent = Pick<ScanEvent, 'partyId' | 'checkpoint' | 'action' | 'qty' | 'method'> & Partial<ScanEvent>

const build = (e: NewEvent): ScanEvent => ({ id: newId(), clientAt: Date.now(), ...ctx(), ...e })

/**
 * Invariant 4: the event and its outbox row are written in ONE local transaction. The UI never waits on the network.
 * `prepare` runs inside that same transaction, so its checks and the writes cannot be split by a second tap that arrives
 * in between (two fast taps used to save two scans, or three undos of one scan). It returns the events to save, or none.
 */
async function commitWith(prepare: () => Promise<ScanEvent[]>, party?: { party: Party; contact: PartyContact }) {
  let events: ScanEvent[] = []
  await db.transaction('rw', db.parties, db.events, db.outbox, async () => {
    events = await prepare()
    if (!events.length && !party) return
    if (party) {
      await db.parties.add(party.party)
      await db.outbox.add({ id: party.party.id, type: 'party', payload: party, attempts: 0, createdAt: nextStamp() })
    }
    await db.events.bulkAdd(events)
    await db.outbox.bulkAdd(events.map((e) => ({ id: e.id, type: 'event' as const, payload: e, attempts: 0, createdAt: nextStamp() })))
  })
  if ((events.length || party) && net.get().online) kickSync()
  return events
}

const commit = (events: ScanEvent[], party?: { party: Party; contact: PartyContact }) => commitWith(async () => events, party)

const passOf = (partyId: string, checkpoint: Checkpoint, who: Kinds, method: Method, reason?: string) =>
  build({ partyId, checkpoint, action: 'pass', qty: headsOf(who), alumnus: who.alumnus, spouse: who.spouse, kids: who.kids, parents: who.parents, method, ...(reason ? { reason } : {}) })

/**
 * Camera scans of each guest at Security while nobody on the pass is in. Kept on this phone only, until the app restarts.
 * Any check-in at Security forgets the guest's count.
 */
const securityScans = new Map<string, number>()
export const SCANS_TO_CHECK_IN = 3

export interface SecurityScan {
  count: number
  /** The check-in the last of the scans saved. */
  event: ScanEvent | null
}

/**
 * Count one camera scan of a pass. The third one checks in everyone registered on it at Security.
 * Null when scans do not count: another stage, or someone on the pass is already in.
 */
export async function scanAtSecurity(partyId: string): Promise<SecurityScan | null> {
  const { session, counter } = prefs.get()
  if (!getCampus().securityStep || stageOfCounter(counter) !== 'security') return null
  const party = await db.parties.get(partyId)
  if (!party) return null
  const state = partyState(party, await db.events.where('partyId').equals(partyId).toArray())
  if (state.stages.security.heads > 0) return null
  const count = (securityScans.get(partyId) ?? 0) + 1
  securityScans.set(partyId, count)
  if (count < SCANS_TO_CHECK_IN) return { count, event: null }
  return { count, event: await checkIn(partyId, allowance(state, 'security', true, doorLimitOf(session)).due, 'qr', 'security') }
}

/**
 * Check some or all of a party in at one stage. A bare head count is split alumnus first, then spouse, then kids.
 * The phone checks the stage caps against its own copy before it saves; the server checks again when the scan arrives.
 * At a campus's first stage a spouse, kids and parents can be added above the guest list (up to the person's limit). Everyone but an
 * admin then gives a reason, which is kept on the scan.
 */
export async function checkIn(partyId: string, who: Kinds | number, method: Method, checkpoint: Checkpoint = 'entry', reason?: string) {
  ctx() // throws before anything is saved when this phone is not set up
  const [saved] = await commitWith(async () => {
    const party = await db.parties.get(partyId)
    if (!party) throw new Error('Unknown guest')
    const kinds = typeof who === 'number' ? splitHeads(who, registeredKinds(party)) : who
    const state = partyState(party, await db.events.where('partyId').equals(partyId).toArray())
    const session = prefs.get().session
    const a = allowance(state, checkpoint, getCampus().securityStep, doorLimitOf(session))
    const problem = whyNot(a, kinds)
    if (problem) throw new Error(problem)
    const above = aboveList(a, kinds)
    const why = reason?.trim()
    if (above && !hasRole(session, 'admin') && !why) throw new Error('Pick a reason for adding people above the guest list')
    return [passOf(partyId, checkpoint, kinds, method, above ? why : undefined)]
  })
  if (checkpoint === 'security') securityScans.delete(partyId)
  return saved!
}

/**
 * Save what a volunteer noted about a guest after an Event check-in. It goes through the outbox like a scan, so it works without signal.
 * Nothing is saved when every field is empty. The server only overwrites the fields filled in, so a blank never erases an earlier note.
 */
export async function saveDetails(partyId: string, d: GuestDetails) {
  if (!hasDetails(d) || isViewer(prefs.get().session)) return
  ctx()
  const payload = { partyId, location: d.location.trim(), organisation: d.organisation.trim(), designation: d.designation.trim(), note: d.note.trim() }
  await db.outbox.add({ id: newId(), type: 'details', payload, attempts: 0, createdAt: nextStamp() })
  if (net.get().online) kickSync()
}

/** Undo = a compensating void event. The original row is never touched. */
export async function voidEvent(original: ScanEvent, reason: string, method: Method = 'search') {
  ctx()
  await commitWith(async () => {
    const party = await db.parties.get(original.partyId)
    const mine = await db.events.where('partyId').equals(original.partyId).toArray()
    // Already undone (a second tap): nothing to do. A void the server refused does not count, so the scan can be undone again.
    if (mine.some((e) => e.action === 'void' && e.voidsEventId === original.id && !e.refused)) return []
    if (party) {
      const later = undoBlockedBy(partyState(party, mine), party, original)
      if (later) throw new Error('Undo ' + STAGE_LABEL[later] + ' first')
    }
    return [build({ partyId: original.partyId, checkpoint: original.checkpoint, action: 'void', qty: 0, voidsEventId: original.id, reason, method })]
  })
}

/** Admin reset: void every live check-in of one party, reason required. */
export async function resetEntry(partyId: string, reason: string) {
  const s = prefs.get().session
  if (!hasRole(s, 'admin')) throw new Error('Only an admin can correct records')
  if (!reason.trim()) throw new Error('A reason is required')
  // Latest stage first: the server will not undo a stage while the next one still counts those people.
  const rank: Record<Checkpoint, number> = { security: 0, entry: 1, dinner: 2 }
  ctx()
  await commitWith(async () => {
    const live = liveEvents(await db.events.where('partyId').equals(partyId).toArray()).sort((a, b) => rank[b.checkpoint] - rank[a.checkpoint])
    return live.map((o) => build({ partyId, checkpoint: o.checkpoint, action: 'void', qty: 0, voidsEventId: o.id, reason, method: 'staff' }))
  })
}

/** Admin: add a spouse, parents or kids to the registered party, with a reason. Needs signal; this phone's copy follows at once. */
export async function raiseParty(partyId: string, add: { spouse: number; parents: number; kids: number }, reason: string) {
  if (!hasRole(prefs.get().session, 'admin')) throw new Error('Only an admin can add people to a party')
  if (reason.trim().length < 3) throw new Error('A reason is required')
  await backend.raiseParty(partyId, add, reason.trim())
  const p = await db.parties.get(partyId)
  if (p) await db.parties.update(partyId, { extraSpouse: p.extraSpouse + add.spouse, parents: p.parents + add.parents, extraKids: p.extraKids + add.kids, partySize: p.partySize + add.spouse + add.parents + add.kids })
}

/** Admin: these two guests are different people. Needs signal (the flag is cleared for everyone), then this phone's copy follows at once. */
export async function resolveReview(partyId: string, note: string) {
  if (!hasRole(prefs.get().session, 'admin')) throw new Error('Only an admin can clear a review')
  if (note.trim().length < 3) throw new Error('A reason is required')
  await backend.resolveReview(partyId, note.trim())
  await db.parties.update(partyId, { possibleDuplicateOf: null })
}

export interface RegisterInput {
  name: string
  mobile: string
  email: string
  batchYear: number
  school: string
  course: string
  spouse: Ynm
  children: number
  parents: number
  parking: Parking
  duplicateOf: string | null
}

async function uniquePassCode() {
  for (;;) {
    const code = newPassCode(getCampus().passPrefix)
    if (!(await db.parties.where('passCode').equals(code).count())) return code
  }
}

/** On-spot guest: id, qr token and pass code are made here so the QR shows instantly, offline too. */
export async function registerOnSpot(input: RegisterInput) {
  const name = input.name.trim().replace(/\s+/g, ' ')
  const mobile = mobileDigits(input.mobile)
  // "B.Tech, Mechanical" is the course and the department, the same split the imported guest list uses.
  const [course = '', department = ''] = input.course.split(',').map((s) => s.trim())
  const party: Party = {
    id: newId(),
    passCode: await uniquePassCode(),
    qrToken: newQrToken(),
    source: 'onspot',
    leadName: name,
    nameLc: name.toLowerCase(),
    batchYear: input.batchYear,
    school: input.school,
    department: department || null,
    course,
    mobileLast4: mobile.slice(-4),
    spouse: input.spouse,
    children: input.children,
    parents: input.parents,
    extraSpouse: 0,
    extraKids: 0,
    partySize: 1 + (input.spouse === 'no' ? 0 : 1) + input.children + input.parents,
    parking: input.parking,
    possibleDuplicateOf: input.duplicateOf,
    deletedAt: null,
  }
  const contact: PartyContact = { mobile: '+91' + mobile, email: input.email.trim() || null }
  // Registered on the spot at the first stage. Where that is Event check-in, everyone on the form is checked in with it.
  // Where it is Security, registering records no check-in: Security checks them in as its own step.
  const entry = getCampus().securityStep ? null : passOf(party.id, 'entry', registeredKinds(party), 'search')
  await commit(entry ? [entry] : [], { party, contact })
  return { party, entry }
}

/** Same last 4 digits and the same batch or a shared name. Server does the real match on the full mobile. */
export async function findPossibleDuplicate(mobile: string, name: string, batchYear: number) {
  const last4 = mobileDigits(mobile).slice(-4)
  if (last4.length < 4) return null
  const tokens = name.toLowerCase().split(/\s+/).filter((t) => t.length > 2)
  const hits = await db.parties.filter((p) => p.mobileLast4 === last4 && (p.batchYear === batchYear || tokens.some((t) => p.nameLc.includes(t)))).toArray()
  return hits[0] ?? null
}

export async function downloadRoster(onProgress: (done: number, total: number) => void) {
  if (!(await finishWipe())) throw new Error('The previous sign-out is still clearing this phone. Close other tabs of this app and try again.')
  const snap = await backend.fetchSnapshot(onProgress)
  await db.transaction('rw', db.parties, db.events, async () => {
    await db.parties.bulkPut(snap.parties)
    await db.events.bulkPut(snap.events)
  })
  prefs.set({ rosterAt: Date.now(), lastSyncAt: Date.now(), partyCursor: snap.cursors?.party ?? 0, eventCursor: snap.cursors?.event ?? 0 })
}

export async function pendingCount() {
  return db.outbox.count()
}

/** Invariant 7: only called after the person has seen the unsynced warning and confirmed, or when the outbox is empty. */
export async function signOutAndWipe() {
  await backend.signOut().catch(() => {})
  await startOver(null)
}

/** Dev: work at another campus. Like signing out and in again: nothing may be waiting to sync, and this phone downloads that campus's guest list. */
export async function switchCampus(code: string) {
  if ((await pendingCount()) > 0) throw new Error('Sync the scans on this phone first')
  const session = await backend.switchCampus?.(code)
  if (!session) throw new Error('You’re not on that campus’s list')
  countersStore.set({ list: BUILTIN_COUNTERS })
  await startOver(session, code)
}

/**
 * Replace this phone's local copy. With `null` the person signed out; with a session, a different person signed in while
 * nothing was waiting to sync, so the phone becomes theirs (they pick a counter and download the roster again).
 * Leaves the app first; the wipe can't hold the UI hostage if the local database is busy.
 */
export async function startOver(session: Session | null, campusCode?: string) {
  // Signed out: no campus either, so the next sign-in asks every campus. The campus change and the wipe flag go in one write,
  // so nothing can sync the new campus's data into the old local copy. The campus name follows from the campusCode change (sync.ts).
  prefs.set({ campusCode: session ? (campusCode ?? prefs.get().campusCode) : null, session, sessionExpired: false, accessRemoved: false, replaced: session ? false : prefs.get().replaced, counter: null, rosterAt: null, lastSyncAt: null, wipePending: true, partyCursor: 0, eventCursor: 0 })
  await finishWipe()
}

export async function resetDemoData() {
  await clearLocalData()
  prefs.set({ rosterAt: null, partyCursor: 0, eventCursor: 0 })
  await downloadRoster(() => {})
}
