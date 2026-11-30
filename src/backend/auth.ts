import type { SupabaseClient } from '@supabase/supabase-js'
import { CAMPUSES, HUB } from '../lib/config.ts'
import { whoamiOutcome } from '../lib/authError.ts'
import { prefs } from '../lib/prefs.ts'
import type { Session } from '../lib/types.ts'
import type { SignInResult } from './types.ts'
import { authApi, campusClient, hub, markDeliberateSignOut, sb } from './clients.ts'
import { fail } from './rows.ts'

interface Who { id: string; email: string; name: string; role: Session['role']; active: boolean }
export const asSession = (w: Who): Session => ({ actorId: w.id, email: w.email, name: w.name, role: w.role })

/** Asks one campus "am I on your list?". unreachable: no answer (offline, project paused). refused: it cannot take this sign-in (set-up problem). Neither is the same as "no". */
export async function whoamiAt(c: SupabaseClient): Promise<{ who: Who | null; unreachable: boolean; refused: boolean }> {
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

export async function sessionFromWhoami(): Promise<SignInResult> {
  const { data: s } = await authApi().getSession()
  const email = s.session?.user.email ?? ''
  if (!HUB) {
    const { data, error } = await sb().rpc('whoami')
    if (error) fail(error)
    const w = data as Who | null
    if (!w || w.active === false || !w.id) {
      // Unlisted or switched off: they get nothing, and are signed out.
      markDeliberateSignOut()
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
  markDeliberateSignOut()
  await hub().auth.signOut({ scope: 'local' })
  prefs.set({ campusCode: null })
  return { rejectedEmail: email }
}

/** Set just before the browser leaves for Google; resume() reads it to tell a new sign-in from a phone that merely reopened the app. */
const FRESH_KEY = 'gh26.freshSignIn'
const FRESH_MS = 10 * 60000
const freshSignIn = () => {
  const at = Number(localStorage.getItem(FRESH_KEY))
  localStorage.removeItem(FRESH_KEY)
  return at > 0 && Date.now() - at < FRESH_MS
}

/** One account, one signed-in device: a new sign-in ends the account's other sessions. Best effort; the sign-in itself must not fail over it. */
const endOtherSessions = () => authApi().signOut({ scope: 'others' }).catch(() => {})

/** The sign-in half of the Backend: Google at the hub, then "which campus lists me?". */
export const supabaseAuth = {
  async signInWithGoogle(): Promise<SignInResult> {
    localStorage.setItem(FRESH_KEY, String(Date.now()))
    const { error } = await authApi().signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + '/' } })
    if (error) return { error: error.message }
    // The browser is on its way to Google. resume() finishes the job when it comes back.
    return new Promise<SignInResult>(() => {})
  },

  async resume(): Promise<SignInResult | null> {
    const { data } = await authApi().getSession()
    if (!data.session) return null
    const fresh = freshSignIn()
    const r = await sessionFromWhoami()
    // Only a confirmed new sign-in of a listed person signs the other devices out.
    if (fresh && ('session' in r || 'choose' in r)) await endOtherSessions()
    return r
  },

  async checkSession() {
    // getUser asks the auth server (a stored token alone proves nothing). A session another sign-in ended answers 403 session_not_found.
    const { error } = await authApi().getUser()
    if (!error) return 'ok' as const
    return error.status === 403 && (error as { code?: string }).code === 'session_not_found' ? ('replaced' as const) : ('unknown' as const)
  },

  async signOut() {
    markDeliberateSignOut()
    await authApi().signOut({ scope: 'local' })
  },

  async switchCampus(code: string): Promise<Session | null> {
    const c = CAMPUSES.find((x) => x.code === code)
    if (!c) return null
    const r = await whoamiAt(campusClient(c))
    if (r.unreachable) throw new Error('Couldn’t reach ' + c.name + '. Check your signal and try again.')
    if (r.refused) throw new Error(c.name + ' can’t accept this sign-in yet. Tell the volunteer desk.')
    return r.who ? asSession(r.who) : null
  },
}
