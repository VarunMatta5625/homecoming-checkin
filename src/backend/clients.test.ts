// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// Node 25 ships its own localStorage that shadows jsdom's, so use a plain in-memory one.
beforeEach(() => {
  const m = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetModules()
})

const campuses = JSON.stringify([
  { code: 'BLR', name: 'Bengaluru', url: 'https://one.example.supabase.co', key: 'k', schema: 'blr' },
  { code: 'HYD', name: 'Hyderabad', url: 'https://one.example.supabase.co', key: 'k', schema: 'hyd' },
  { code: 'VSKP', name: 'Visakhapatnam', url: 'https://vskp.example.supabase.co', key: 'k' },
])

/** The schema a data call asks for is the only thing that keeps campuses apart in a shared project. */
test('each campus client asks for its own schema, and for public when none is set', async () => {
  vi.stubEnv('VITE_CAMPUSES', campuses)
  vi.stubEnv('VITE_HUB_URL', 'https://hub.example.supabase.co')
  vi.stubEnv('VITE_HUB_KEY', 'k')
  const asked: Array<string | null> = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    asked.push(new Headers(init.headers).get('content-profile'))
    return new Response('null', { headers: { 'content-type': 'application/json' } })
  }))
  const { CAMPUSES } = await import('../lib/config.ts')
  const { campusClient, hub } = await import('./clients.ts')
  vi.spyOn(hub().auth, 'getSession').mockResolvedValue({ data: { session: null }, error: null })
  for (const c of CAMPUSES) await campusClient(c).rpc('whoami')
  expect(asked).toEqual(['blr', 'hyd', 'public'])
})
