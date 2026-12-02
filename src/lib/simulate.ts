import { db } from './db.ts'
import { checkIn } from './actions.ts'
import { qrPayload, parseQr } from './ids.ts'
import { getCampus } from './campus.ts'
import { prefs } from './prefs.ts'
import { checkInView, allowance, doorLimitOf, STAGE_LABEL } from './stage.ts'
import { partyState } from './state.ts'
import type { Checkpoint, Party } from './types.ts'

/** Dev tool: how many passes one run scans. The test guest list holds 20 per campus. */
export const SIM_COUNT = 20

export type SimState = 'waiting' | 'scanning' | 'in' | 'already' | 'blocked' | 'failed'

export interface SimResult {
  state: Exclude<SimState, 'waiting' | 'scanning'>
  note: string
  /** The scan's id, so the server's verdict can be read from the outbox afterwards. */
  eventId?: string
}

/** The guests a run scans: guest-list passes (not on-spot), not removed, in pass-code order. */
export async function simulationGuests(count = SIM_COUNT): Promise<Party[]> {
  const all = await db.parties.filter((p) => p.source === 'booked' && !p.deletedAt).toArray()
  return all.sort((a, b) => a.passCode.localeCompare(b.passCode)).slice(0, count)
}

/**
 * Scan one pass the way a phone does: the pass's QR text, read back into a token, found on this phone's roster, then the
 * same check-in everyone uses, for everyone still expected at this stage. Nothing is faked on the way, so the scan reaches the
 * server through the outbox like any other.
 */
export async function scanPass(party: Party, stage: Checkpoint): Promise<SimResult> {
  const { passPrefix, securityStep } = getCampus()
  const token = parseQr(qrPayload(party.qrToken, passPrefix), passPrefix)
  const found = token ? await db.parties.where('qrToken').equals(token).first() : undefined
  if (!found || found.deletedAt) return { state: 'failed', note: 'Pass not found on this phone' }
  const state = partyState(found, await db.events.where('partyId').equals(found.id).toArray())
  const a = allowance(state, stage, securityStep, doorLimitOf(prefs.get().session))
  const view = checkInView(a)
  if (view === 'done') return { state: 'already', note: 'Already checked in here' }
  if (view === 'blocked') return { state: 'blocked', note: a.before ? 'Not through ' + STAGE_LABEL[a.before] + ' yet' : 'Nobody to check in' }
  try {
    const saved = await checkIn(found.id, a.due, 'qr', stage)
    return { state: 'in', note: 'Checked in ' + saved.qty, eventId: saved.id }
  } catch (e) {
    return { state: 'failed', note: e instanceof Error ? e.message : 'Couldn’t check in' }
  }
}

export type Verdict = 'synced' | 'waiting' | { refused: string }

/** What the server did with a scan: its outbox row is gone once accepted, and keeps the server's reason when refused. */
export async function verdictOf(eventId: string): Promise<Verdict> {
  const row = await db.outbox.get(eventId)
  return !row ? 'synced' : row.lastError ? { refused: row.lastError } : 'waiting'
}
