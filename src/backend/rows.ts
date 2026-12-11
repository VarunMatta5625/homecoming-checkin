import { authFailure } from '../lib/authError.ts'
import type { Counter } from '../lib/config.ts'
import { prefs } from '../lib/prefs.ts'
import type { Party, ScanEvent } from '../lib/types.ts'

export type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export const toParty = (r: Row): Party => ({
  id: r.id,
  passCode: r.pass_code,
  qrToken: r.qr_token,
  source: r.source,
  leadName: r.lead_name,
  nameLc: String(r.lead_name).toLowerCase(),
  batchYear: r.batch_year,
  school: r.school,
  department: r.department,
  course: r.course,
  mobileLast4: r.mobile_last4 ?? '',
  spouse: r.spouse,
  children: r.children,
  parents: r.parents ?? 0,
  extraSpouse: r.extra_spouse ?? 0,
  extraKids: r.extra_kids ?? 0,
  partySize: r.party_size,
  parking: r.parking,
  possibleDuplicateOf: r.possible_duplicate_of,
  deletedAt: r.deleted_at,
})

export const toEvent = (r: Row): ScanEvent => ({
  id: r.id,
  seq: r.seq,
  partyId: r.party_id,
  checkpoint: r.checkpoint,
  action: r.action,
  qty: r.qty,
  alumnus: r.alumnus ?? undefined,
  spouse: r.spouse ?? undefined,
  kids: r.kids ?? undefined,
  parents: r.parents ?? undefined,
  siblings: r.siblings ?? undefined,
  voidsEventId: r.voids_event_id,
  reason: r.reason,
  overrideReason: r.override_reason,
  method: r.method,
  actorId: r.actor_id,
  actorName: r.actor_name ?? '',
  counter: r.counter ?? '',
  deviceId: r.device_id,
  clientAt: Number(r.client_at),
  receivedAt: Number(r.received_at),
})

/** Turns an RPC error into a thrown Error. An auth failure also flags the session as expired. */
export function fail(error: { message: string; code?: string; status?: number }): never {
  const why = authFailure(error)
  if (why && prefs.get().session) prefs.set(why === 'removed' ? { accessRemoved: true } : { sessionExpired: true })
  throw new Error(error.message)
}

/** A function that isn't there means that migration hasn't been applied to this project yet. */
export function migrationFail(error: { message: string; code?: string; status?: number }, migration: number, what: string): never {
  if (error.code === 'PGRST202' || /could not find the function/i.test(error.message)) {
    throw new Error('The database needs its latest update (migration ' + migration + ') before it can ' + what + '.')
  }
  return fail(error)
}

export const toCounter = (r: Row): Counter => ({ code: String(r.code), label: String(r.label), kind: r.kind as Counter['kind'], active: r.active !== false })
