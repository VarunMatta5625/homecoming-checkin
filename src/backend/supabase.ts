import { CAMPUSES, HUB, HUB_KEY, HUB_URL } from '../lib/config.ts'
import { prefs } from '../lib/prefs.ts'
import type { AlumniRow, OutboxItem, Party, PartyContact, PushResult, ScanEvent } from '../lib/types.ts'
import type { GuestRow, PassRow } from '../lib/guestImport.ts'
import type { SavedDetails } from '../lib/details.ts'
import type { AdminUser, AuditCursor, AuditPage, Backend, Cursors, DeviceRow, FlushPreview, FlushResult, ImportResult, Snapshot } from './types.ts'
import { supabaseAuth } from './auth.ts'
import { activeConn, campusClient, sb } from './clients.ts'
import { fail, migrationFail, toCounter, toEvent, toParty, type Row } from './rows.ts'

const PAGE = 1000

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

/** The live Backend: sign-in lives in ./auth.ts, the connections in ./clients.ts, and everything below is data calls. */
export const supabaseBackend: Backend = {
  ...supabaseAuth,

  async fetchSnapshot(onProgress) {
    const { count } = await sb().from('parties').select('id', { count: 'exact', head: true })
    const total = count ?? 0
    onProgress(0, total)
    return fetchPages({ party: 0, event: 0 }, (n) => onProgress(Math.min(n, total), total))
  },

  fetchChanges(from) {
    return fetchPages(from)
  },

  async fetchAlumni(onPage) {
    const rows: AlumniRow[] = []
    let after: number | null = 0
    while (after !== null) {
      const { data, error } = await sb().rpc('get_alumni', { p_after: after })
      if (error) migrationFail(error, 30, 'show the alumni list')
      const d = data as { rows: AlumniRow[]; next: number | null }
      rows.push(...d.rows)
      after = d.next
      onPage(rows.length)
    }
    return rows
  },

  async searchAlumni(query, year, school) {
    const { data, error } = await sb().rpc('search_alumni', { p_q: query, p_year: year, p_school: school })
    if (error) migrationFail(error, 30, 'search every campus')
    return data as { rows: AlumniRow[]; more: boolean }
  },

  async getAlumniContact(id) {
    const { data, error } = await sb().rpc('get_alumni_contact', { p_id: id })
    if (error) migrationFail(error, 30, 'show alumni contacts')
    return data as { mobile: string | null; email: string | null }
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
      securityStep: r.securityStep === true, verificationStep: r.verificationStep === true, minBatchYear: r.minBatchYear, maxBatchYear: r.maxBatchYear, schools: r.schools, passPrefix: r.passPrefix,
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
    const args = { p_email: u.email, p_name: u.name, p_role: u.role, p_active: u.active }
    const { error } = await sb().rpc('admin_set_user', args)
    if (error) fail(error)
    // A dev works at every campus, and each campus keeps its own staff list, so a dev is saved at all of them. The person saving is
    // a dev at each campus too, which is what lets them write there. Saving again retries the campuses that failed.
    if (HUB && u.role === 'dev') {
      const here = prefs.get().campusCode
      const others = CAMPUSES.filter((c) => c.code !== here)
      const results = await Promise.allSettled(others.map(async (c) => {
        const { error: e } = await campusClient(c).rpc('admin_set_user', args)
        if (e) throw new Error(e.message)
      }))
      const missed = others.filter((_, i) => results[i]!.status === 'rejected').map((c) => c.name)
      if (missed.length) throw new Error('Saved here, but not at ' + missed.join(' and ') + '. Check your signal and press Save again, or switch to that campus and add them there.')
    }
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

  async getPartyDetails(partyId) {
    const { data, error } = await sb().rpc('get_party_details', { p_party_id: partyId })
    if (error) fail(error)
    return (data as SavedDetails | null) ?? null
  },

  async raiseParty(partyId, add, reason) {
    const { error } = await sb().rpc('admin_raise_party', { p_party_id: partyId, p_add_spouse: add.spouse, p_add_parents: add.parents, p_add_kids: add.kids, p_reason: reason })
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
