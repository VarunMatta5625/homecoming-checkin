// @vitest-environment jsdom
// Local end-to-end check: the app's own data layer against PostgREST over the merged copy. Never points at a live project.
// Run through 9-e2e.sh, which copies this into src/ for the run and removes it afterwards.
import { createHmac } from 'node:crypto'
import { expect, test, vi } from 'vitest'

const picks = JSON.parse(process.env.E2E!)
const REST = 'http://localhost:3939'
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
function token(who: { sub: string; email: string }, issuer: string) {
  const body = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: who.sub, email: who.email, role: 'authenticated', iss: issuer, exp: Math.floor(Date.now() / 1000) + 600, app_metadata: { provider: 'google' }, user_metadata: { email_verified: true } })
  return body + '.' + createHmac('sha256', 'local-test-secret-local-test-secret-123').update(body).digest('base64url')
}

test('the app talks to each campus schema and only to it', async () => {
  const m = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const real = globalThis.fetch
  // With nobody signed in the client sends the publishable key as the token; Supabase's gateway turns that into the
  // signed-out role. Plain PostgREST has no gateway, so drop it here.
  vi.stubGlobal('fetch', (url: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    if (headers.get('authorization') === 'Bearer unused') headers.delete('authorization')
    return real(String(url).replace('https://one.example.supabase.co/rest/v1', REST), { ...init, headers })
  })
  const campuses = (['VSKP', 'BLR', 'HYD'] as const).map((code) => ({ code, name: code, url: 'https://one.example.supabase.co', key: 'unused', schema: code.toLowerCase() }))
  vi.stubEnv('VITE_CAMPUSES', JSON.stringify(campuses))
  vi.stubEnv('VITE_HUB_URL', 'https://one.example.supabase.co')
  vi.stubEnv('VITE_HUB_KEY', 'unused')
  const { CAMPUSES } = await import('../lib/config.ts')
  const { campusClient, hub } = await import('./clients.ts')
  const { supabaseBackend: app } = await import('./supabase.ts')
  const { whoamiAt } = await import('./auth.ts')
  const { prefs } = await import('../lib/prefs.ts')
  let jwt: string | null = null
  vi.spyOn(hub().auth, 'getSession').mockImplementation(async () => ({ data: { session: jwt ? ({ access_token: jwt } as never) : null }, error: null }))

  const scanCounts = async () => {
    const out: Record<string, number> = {}
    for (const c of CAMPUSES) {
      const k = c.code.toLowerCase()
      jwt = token(picks[k].admin, picks[k].issuer)
      prefs.set({ campusCode: c.code })
      out[k] = (await app.fetchSnapshot!(() => {})).events.length
    }
    return out
  }

  for (const c of CAMPUSES) {
    const k = c.code.toLowerCase(), p = picks[k]
    jwt = token(p.admin, p.issuer)
    prefs.set({ campusCode: c.code })
    const who = await whoamiAt(campusClient(c))
    expect([who.unreachable, who.refused, !!who.who], c.code + ' whoami').toEqual([false, false, true])
    expect((await app.getSettings!()).code).toBe(c.code)
    expect((await app.listCounters!()).length).toBe(p.counters)
    const snap = await app.fetchSnapshot!(() => {})
    expect([snap.parties.length, snap.events.length], c.code + ' snapshot').toEqual([p.parties, p.scans])
    expect((await app.listUsers!()).length).toBe(p.staff)
    expect((await app.exportPasses!()).length).toBeGreaterThan(0)
    expect((await app.auditFeed!()).entries.length).toBeGreaterThan(0)
    expect((await app.listDevices!()).length).toBeGreaterThan(0)
  }

  // A scan and the heartbeat at Visakhapatnam must land there and nowhere else.
  const before = await scanCounts()
  jwt = token(picks.vskp.admin, picks.vskp.issuer)
  prefs.set({ campusCode: 'VSKP' })
  const device = crypto.randomUUID(), scan = crypto.randomUUID()
  const res = await app.pushBatch!([{ id: scan, type: 'event', createdAt: Date.now(), attempts: 0, payload: { id: scan, partyId: picks.vskp.free, checkpoint: 'entry', action: 'pass', qty: 1, alumnus: 1, spouse: 0, kids: 0, parents: 0, method: 'search', counter: 'GATE-1', deviceId: device, clientAt: Date.now() } } as never])
  expect(res.map((r) => r.status + ('reason' in r ? ':' + r.reason : ''))).toEqual(['accepted'])
  await app.heartbeat!({ deviceId: device, counter: 'GATE-1', pending: 0, appVersion: 'e2e' })
  const after = await scanCounts()
  expect(after).toEqual({ ...before, vskp: before.vskp! + 1 })

  // Listed only at Bengaluru: nothing at the other two.
  jwt = token(picks.onlyBlr, picks.blr.issuer)
  const seen = []
  for (const c of CAMPUSES) seen.push(!!(await whoamiAt(campusClient(c))).who)
  expect(seen).toEqual([false, true, false])
  prefs.set({ campusCode: 'HYD' })
  await expect(app.fetchSnapshot!(() => {})).rejects.toThrow('Your account is switched off or removed')

  // Not signed in: refused at every campus.
  jwt = null
  for (const c of CAMPUSES) {
    const { error } = await campusClient(c).rpc('get_snapshot')
    expect(error?.code, c.code + ' signed out').toBe('42501')
  }
  // The old place, public, holds nothing.
  jwt = token(picks.blr.admin, picks.blr.issuer)
  const old = await campusClient({ code: 'OLD', name: 'old', url: 'https://one.example.supabase.co', key: 'unused' }).rpc('whoami')
  expect(old.error?.code).toBe('PGRST202')
})
