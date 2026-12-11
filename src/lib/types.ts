export type Role = 'volunteer' | 'staff' | 'admin' | 'dev'
export type Ynm = 'no' | 'yes' | 'maybe'
export type Parking = 'none' | 'two_wheeler' | 'four_wheeler'
/** Stages of a visit. 'verification' and 'security' exist at some campuses only; 'entry' is shown as "Event check-in"; 'dinner' is a check-in into the dinner arena. */
export type Checkpoint = 'verification' | 'security' | 'entry' | 'dinner'
export type Method = 'qr' | 'search' | 'code' | 'staff'

/** Roster row held on every phone. No full mobile number or email (privacy invariant 6). */
export interface Party {
  id: string
  passCode: string
  qrToken: string
  source: 'booked' | 'onspot'
  leadName: string
  nameLc: string
  batchYear: number
  school: string | null
  department: string | null
  course: string | null
  mobileLast4: string
  spouse: Ynm
  children: number
  /** The alumnus's parents on the guest list (0 to 2). Parents can also be counted at the door above this. */
  parents: number
  /** Spouses and kids added by an admin on top of the guest list (the registered party can only grow that way). */
  extraSpouse: number
  extraKids: number
  partySize: number
  parking: Parking
  possibleDuplicateOf: string | null
  deletedAt: string | null
}

/** Append-only. Undo is a compensating 'void' event. */
export interface ScanEvent {
  id: string
  /** Server order. Set once the server has confirmed the event. */
  seq?: number
  partyId: string
  checkpoint: Checkpoint
  action: 'pass' | 'void'
  /** Headcount checked in: alumnus + spouse + kids + parents + siblings. */
  qty: number
  /** Who came in this scan (0 or 1, then counts). Absent on rows saved before migration 14: see eventKinds(). */
  alumnus?: number
  spouse?: number
  kids?: number
  /** The alumnus's parents. Never on the guest list: counted at the door only. */
  parents?: number
  /** The alumnus's siblings. Never on the guest list: counted at the door only. */
  siblings?: number
  voidsEventId?: string | null
  reason?: string | null
  overrideReason?: string | null
  method: Method
  actorId: string
  /** Display name of the actor. The server resolves it from actor_id. */
  actorName: string
  counter: string
  deviceId: string
  clientAt: number
  receivedAt?: number
  /** Why the server refused this scan (for example another phone got there first). A refused scan stays in the list but does not count. */
  refused?: string | null
}

export interface OutboxItem {
  id: string
  type: 'party' | 'event' | 'details'
  /** type 'party': { party, contact }; type 'event': a ScanEvent; type 'details': { partyId } and the GuestDetails fields */
  payload: unknown
  attempts: number
  createdAt: number
  lastError?: string | null
}

export interface Session {
  actorId: string
  email: string
  name: string
  role: Role
}

export interface PartyContact {
  mobile: string
  email: string | null
}

export type PushResult = { id: string; status: 'accepted' | 'duplicate' } | { id: string; status: 'rejected'; reason: string }

const roleRank: Record<Role, number> = { volunteer: 0, staff: 1, admin: 2, dev: 3 }
/** A staff account only looks at Stats: no scanning, search, registering, counters or records. Admins and devs do all of that and more. */
export const isViewer = (s: Session | null) => s?.role === 'staff'
export const hasRole = (s: Session | null, min: Role) => !!s && roleRank[s.role] >= roleRank[min]

/** One alumnus as the server sends it: id, regd, name, batch year, school, course, department, last 4 of the mobile. A search of every campus adds the campus. */
export type AlumniRow = [number, string, string, number | null, string, string, string, string, string?]
