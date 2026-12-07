import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { CAMPUSES, HUB, HUB_KEY, HUB_URL, SUPABASE_KEY, SUPABASE_URL, type CampusConn } from '../lib/config.ts'
import { prefs } from '../lib/prefs.ts'

/** A deliberate sign-out is not an expired session. */
let deliberate = false
export const markDeliberateSignOut = () => { deliberate = true }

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
export function hub(): SupabaseClient {
  if (!hubClient) {
    hubClient = createClient(HUB_URL, HUB_KEY, { auth: { ...AUTH_OPTS, storageKey: 'sb-hub-auth' } })
    watch(hubClient)
  }
  return hubClient
}

/** A campus client sends the hub's token with every request. It has no login of its own. */
export function campusClient(c: CampusConn): SupabaseClient {
  let cl = campusClients.get(c.code)
  if (!cl) {
    // One project per campus, or one shared project with a schema per campus: then only the schema tells them apart.
    // The cast only quiets the types: none are generated, and every campus has the same tables.
    cl = createClient(c.url, c.key, { db: { schema: (c.schema ?? 'public') as 'public' }, accessToken: async () => (await hub().auth.getSession()).data.session?.access_token ?? null })
    campusClients.set(c.code, cl)
  }
  return cl
}


/** The campus this phone works with: the one sign-in found, or the only project in one-project mode. */
export function activeConn(): { url: string; key: string } {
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
export const authApi = () => (HUB ? hub().auth : sb().auth)

/** Build the auth client before the router runs: coming back from Google it trades the ?code= in the address for a session. */
export function initAuth() {
  void authApi()
}
