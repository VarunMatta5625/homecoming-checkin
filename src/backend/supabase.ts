import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { CAMPUSES, HUB, HUB_KEY, HUB_URL, SUPABASE_KEY, SUPABASE_URL, type CampusConn, type Counter } from '../lib/config.ts'
import { authFailure, whoamiOutcome } from '../lib/authError.ts'
import { prefs } from '../lib/prefs.ts'
import type { OutboxItem, Party, PartyContact, PushResult, ScanEvent, Session } from '../lib/types.ts'
import type { GuestRow, PassRow } from '../lib/guestImport.ts'
import type { AdminUser, AuditCursor, AuditPage, Backend, Cursors, DeviceRow, FlushPreview, FlushResult, ImportResult, SignInResult, Snapshot } from './types.ts'

const PAGE = 1000

/** A deliberate sign-out is not an expired session. */
let deliberate = false

/** Auth state changes of whichever client owns the login: the hub, or (one-project mode) the campus itself. */
function watch(c: SupabaseClient) {
  c.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      if (!deliberate && prefs.get().session) prefs.set({ sessionExpired: true })
      deliberate = false
    }
    // The same session refreshed itself (for example after a long offline stretch): it is not expired after all.
    if (event === 'TOKEN_REFRESHED' && prefs.get().sessionExpired) prefs.set({ sessionExpired: false })
  })
}

const AUTH_OPTS = { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' } as const

let client: SupabaseClient | null = null
let hubClient: SupabaseClient | null = null
const campusClients = new Map<string, SupabaseClient>()

/** The hub client signs people in and keeps the session. Created on first use, so demo mode never builds a client. */
function hub(): SupabaseClient {
  if (!hubClient) {
    hubClient = createClient(HUB_URL, HUB_KEY, { auth: { ...AUTH_OPTS, storageKey: 'sb-hub-auth' } })
    watch(hubClient)
  }
  return hubClient
}

/** A campus client sends the hub's token with every request. It has no login of its own. */
function campusClient(c: CampusConn): SupabaseClient {
  let cl = campusClients.get(c.code)
  if (!cl) {
    cl = createClient(c.url, c.key, { accessToken: async () => (await hub().auth.getSession()).data.session?.access_token ?? null })
    campusClients.set(c.code, cl)
  }
  return cl
}

/** The campus this phone works with: the one sign-in found, or the only project in one-project mode. */
function activeConn(): { url: string; key: string } {
  if (!HUB) return { url: SUPABASE_URL, key: SUPABASE_KEY }
  const c = CAMPUSES.find((x) => x.code === prefs.get().campusCode)
  if (!c) throw new Error('No campus chosen yet')
  return c
}

/** The client every data call goes through. */
export function sb(): SupabaseClient {
  if (HUB) return campusClient(activeConn() as CampusConn)
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: AUTH_OPTS })
    watch(client)
  }
  return client
}

/** Where login lives: the hub, or the campus project in one-project mode. */
const authApi = () => (HUB ? hub().auth : sb().auth)

/** Build the auth client before the router runs: coming back from Google it trades the ?code= in the address for a session. */
export function initAuth() {
  void authApi()
}

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const toParty = (r: Row): Party => ({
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
  extraSpouse: r.extra_spouse ?? 0,
  extraKids: r.extra_kids ?? 0,
  partySize: r.party_size,
  parking: r.parking,
  possibleDuplicateOf: r.possible_duplicate_of,
  deletedAt: r.deleted_at,
})

const toEvent = (r: Row): ScanEvent => ({
  id: r.id,
  seq: r.seq,
  partyId: r.party_id,
  checkpoint: r.checkpoint,
  action: r.action,
  qty: r.qty,
  alumnus: r.alumnus ?? undefined,
  spouse: r.spouse ?? undefined,
  kids: r.kids ?? undefined,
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
function fail(error: { message: string; code?: string; status?: number }): never {
  const why = authFailure(error)
  if (why && prefs.get().session) prefs.set(why === 'removed' ? { accessRemoved: true } : { sessionExpired: true })
  throw new Error(error.message)
}

/** A function that isn't there means that migration hasn't been applied to this project yet. */
function migrationFail(error: { message: string; code?: string; status?: number }, migration: number, what: string): never {
  if (error.code === 'PGRST202' || /could not find the function/i.test(error.message)) {
    throw new Error('The database needs its latest update (migration ' + migration + ') before it can ' + what + '.')
  }
  return fail(error)
}

const toCounter = (r: Row): Counter => ({ code: String(r.code), label: String(r.label), kind: r.kind as Counter['kind'], active: r.active !== false })

async function fetchPages(from: Cursors, onPage?: (parties: number) => void): Promise<Snapshot> {
  const parties: Party[] = []
  const events: ScanEvent[] = []
  const cur = { ...from }
  for (;;) {
    const { data, error } = await sb().rpc('get_snapshot', { p_party_after: cur.party, p_event_after: cur.event, p_limit: PAGE })
    if (error) fail(error)
    const d = data as { parties: Row[]; events: Row[]; party_cursor: number; event_cursor: number; more: boolean }
    parties.push(...d.parties.map(toParty))
    events.push(...d.events.map(toEvent))
    cur.party = d.party_cursor
    cur.event = d.event_cursor
    onPage?.(parties.length)
    if (!d.more) break
  }
  return { parties, events, cursors: cur }
}

interface Who { id: string; email: string; name: string; role: Session['role']; active: boolean }
const asSession = (w: Who): Session => ({ actorId: w.id, email: w.email, name: w.name, role: w.role })

/** Asks one campus "am I on your list?". unreachable: no answer (offline, project paused). refused: it cannot take this sign-in (set-up problem). Neither is the same as "no". */
async function whoamiAt(c: SupabaseClient): Promise<{ who: Who | null; unreachable: boolean; refused: boolean }> {
  try {
    const { data, error } = await c.rpc('whoami')
    if (error) {
      const why = whoamiOutcome(error)
      return { who: null, unreachable: why === 'down', refused: why === 'refused' }
    }
    const w = data as Who | null
    return { who: w && w.active !== false && w.id ? w : null, unreachable: false, refused: false }
  } catch {
    return { who: null, unreachable: true, refused: false }
  }
}

async function sessionFromWhoami(): Promise<SignInResult> {
  const { data: s } = await authApi().getSession()
  const email = s.session?.user.email ?? ''
  if (!HUB) {
    const { data, error } = await sb().rpc('whoami')
    if (error) fail(error)
    const w = data as Who | null
    if (!w || w.active === false || !w.id) {
      // Unlisted or switched off: they get nothing, and are signed out.
      deliberate = true
      await sb().auth.signOut({ scope: 'local' })
      return { rejectedEmail: email }
    }
    return { session: asSession(w) }
  }
  // Hub sign-in: ask the campus this phone already works with, or every campus when it is not known yet.
  const stored = prefs.get().campusCode
  const targets = stored ? CAMPUSES.filter((c) => c.code === stored) : CAMPUSES
  const results = await Promise.all(targets.map(async (c) => ({ c, ...(await whoamiAt(campusClient(c))) })))
  const found = results.filter((r) => r.who)
  if (found.length === 1) {
    prefs.set({ campusCode: found[0]!.c.code })
    return { session: asSession(found[0]!.who!) }
  }
  if (found.length > 1) return { choose: found.map((f) => ({ code: f.c.code, name: f.c.name, session: asSession(f.who!) })) }
  if (results.some((r) => r.unreachable)) return { error: 'Couldn’t reach every campus. Check your signal and try again.' }
  const refusedBy = results.find((r) => r.refused)
  if (refusedBy) return { error: refusedBy.c.name + ' can’t accept this sign-in yet. Try again, and if it keeps happening, tell the volunteer desk.' }
  // Every campus answered and none lists this person: they get nothing, and are signed out of the hub.
  deliberate = true
  await hub().auth.signOut({ scope: 'local' })
  prefs.set({ campusCode: null })
  return { rejectedEmail: email }
}

export const supabaseBackend: Backend = {
  async signInWithGoogle() {
    const { error } = await authApi().signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + '/' } })
    if (error) return { error: error.message }
    // The browser is on its way to Google. resume() finishes the job when it comes back.
    return new Promise<SignInResult>(() => {})
  },

  async resume() {
    const { data } = await authApi().getSession()
    return data.session ? sessionFromWhoami() : null
  },

  async signOut() {
    deliberate = true
    await authApi().signOut({ scope: 'local' })
  },

  async switchCampus(code) {
    const c = CAMPUSES.find((x) => x.code === code)
    if (!c) return null
    const r = await whoamiAt(campusClient(c))
    if (r.unreachable) throw new Error('Couldn’t reach ' + c.name + '. Check your signal and try again.')
    if (r.refused) throw new Error(c.name + ' can’t accept this sign-in yet. Tell the volunteer desk.')
    return r.who ? asSession(r.who) : null
  },

  async fetchSnapshot(onProgress) {
    const { count } = await sb().from('parties').select('id', { count: 'exact', head: true })
    const total = count ?? 0
    onProgress(0, total)
    return fetchPages({ party: 0, event: 0 }, (n) => onProgress(Math.min(n, total), total))
  },

  fetchChanges(from) {
    return fetchPages(from)
  },

  async pushBatch(items: OutboxItem[]): Promise<PushResult[]> {
    const { data, error } = await sb().rpc('push_batch', { items: items.map((i) => ({ id: i.id, type: i.type, payload: i.payload })) })
    if (error) fail(error)
    return (data as Row[]).map((r) => (r.status === 'rejected' ? { id: r.id, status: 'rejected' as const, reason: String(r.reason) } : { id: r.id, status: r.status as 'accepted' | 'duplicate' }))
  },

  async heartbeat(info) {
    await sb().rpc('device_heartbeat', {
      p_device_id: info.deviceId,
      p_counter: info.counter,
      p_pending_count: info.pending,
      p_app_version: info.appVersion,
      p_client_now: new Date().toISOString(),
    })
  },

  async listCounters() {
    const { data, error } = await sb().from('counters').select('code,label,kind,active')
    if (error) fail(error)
    return (data as Row[]).map(toCounter)
  },

  async getSettings() {
    const { data, error } = await sb().rpc('get_settings')
    if (error) migrationFail(error, 14, 'read the campus settings')
    const r = data as Row
    return {
      code: r.campusCode, name: r.campusName, eventName: r.eventName, eventDate: r.eventDate ?? null, venue: r.venue ?? null,
      securityStep: r.securityStep === true, minBatchYear: r.minBatchYear, maxBatchYear: r.maxBatchYear, schools: r.schools,
    }
  },

  async ping() {
    if (!navigator.onLine) return false
    try {
      const conn = HUB && !prefs.get().campusCode ? { url: HUB_URL, key: HUB_KEY } : activeConn()
      const res = await fetch(conn.url + '/auth/v1/health', { headers: { apikey: conn.key }, cache: 'no-store', signal: AbortSignal.timeout(5000) })
      return res.ok
    } catch {
      return false
    }
  },

  async listUsers() {
    const { data, error } = await sb().rpc('admin_list_users')
    if (error) fail(error)
    return data as AdminUser[]
  },

  async saveUser(u) {
    const { error } = await sb().rpc('admin_set_user', { p_email: u.email, p_name: u.name, p_role: u.role, p_active: u.active })
    if (error) fail(error)
  },

  async importUsers(rows) {
    const { data, error } = await sb().rpc('admin_import_users', { p_rows: rows })
    if (error) migrationFail(error, 16, 'add people from a list')
    return data as { added: number; updated: number; unchanged: number }
  },

  async deleteUser(email) {
    const { error } = await sb().rpc('admin_delete_user', { p_email: email })
    if (error) migrationFail(error, 11, 'delete people')
  },

  async importGuests(rows: GuestRow[], opts) {
    const { data, error } = await sb().rpc('admin_import_guests', { p_filename: opts.filename, p_rows: rows, p_replace: opts.replace })
    if (error) fail(error)
    return data as ImportResult
  },

  async exportPasses() {
    const { data, error } = await sb().rpc('admin_export_passes')
    if (error) fail(error)
    return data as PassRow[]
  },

  async flushPreview() {
    const { data, error } = await sb().rpc('admin_flush_preview')
    if (error) migrationFail(error, 10, 'flush check-ins')
    return data as FlushPreview
  },

  async flushCheckins(opts) {
    const { data, error } = await sb().rpc('admin_flush_checkins', { p_reason: opts.reason, p_remove_onspot: opts.removeOnSpot })
    if (error) migrationFail(error, 10, 'flush check-ins')
    return data as FlushResult
  },

  async resolveReview(partyId, note) {
    const { error } = await sb().rpc('resolve_review', { p_party_id: partyId, p_note: note })
    if (error) migrationFail(error, 12, 'clear duplicate flags')
  },

  async getContact(partyId) {
    const { data, error } = await sb().rpc('get_party_contact', { p_party_id: partyId })
    if (error) fail(error)
    const c = data as { mobile: string | null; email: string | null } | null
    return c?.mobile ? ({ mobile: c.mobile, email: c.email } satisfies PartyContact) : null
  },

  async raiseParty(partyId, addSpouse, addKids, reason) {
    const { error } = await sb().rpc('admin_raise_party', { p_party_id: partyId, p_add_spouse: addSpouse, p_add_kids: addKids, p_reason: reason })
    if (error) migrationFail(error, 14, 'add people to a party')
  },

  async setCounterCount(kind, count) {
    const { data, error } = await sb().rpc('admin_set_counter_count', { p_kind: kind, p_count: count })
    if (error) migrationFail(error, 14, 'change the number of counters')
    return (data as Row[]).map(toCounter)
  },

  async listDevices() {
    const { data, error } = await sb().rpc('admin_list_devices')
    if (error) migrationFail(error, 12, 'list devices')
    return (data as Row[]).map((r): DeviceRow => ({
      deviceId: r.deviceId, name: r.name, email: r.email, counter: r.counter, pending: r.pending ?? 0, appVersion: r.appVersion,
      lastSyncAt: Number(r.lastSyncAt), clockOffsetMs: r.clockOffsetMs,
    }))
  },

  async auditFeed(before?: AuditCursor) {
    const { data, error } = await sb().rpc('audit_feed', { p_limit: 100, p_before_us: before?.atUs ?? null, p_before_key: before?.key ?? null })
    if (error) migrationFail(error, 13, 'show the audit log')
    return data as AuditPage
  },

  async clearAuditLog(reason) {
    const { error } = await sb().rpc('admin_clear_audit_log', { p_reason: reason })
    if (error) migrationFail(error, 13, 'clear the audit log')
  },
}
