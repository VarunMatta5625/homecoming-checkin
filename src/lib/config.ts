/** Live mode talks to Supabase. Without both values (or with VITE_DEMO=true) the app runs on built-in demo data. */
export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '').trim()
export const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim()
/** Sign-in through the hub: everyone signs in at the hub, and the campus projects trust its token. */
export const HUB_URL = (import.meta.env.VITE_HUB_URL ?? '').trim()
export const HUB_KEY = (import.meta.env.VITE_HUB_KEY ?? '').trim()
export interface CampusConn {
  code: string
  name: string
  url: string
  key: string
  /** The database schema holding this campus, when the campuses share one project. Absent: the project's public schema. */
  schema?: string
}
/** VITE_CAMPUSES is a JSON list of { code, name, url, key, schema? }. URLs and publishable keys are public values. */
function readCampuses(): CampusConn[] {
  try {
    const raw = JSON.parse(import.meta.env.VITE_CAMPUSES ?? '[]') as Partial<CampusConn>[]
    return raw.filter((c): c is CampusConn => !!c.code && !!c.name && !!c.url && !!c.key)
  } catch {
    return []
  }
}
export const CAMPUSES: CampusConn[] = readCampuses()
export const HUB = !!HUB_URL && !!HUB_KEY && CAMPUSES.length > 0
export const LIVE = import.meta.env.VITE_DEMO !== 'true' && (HUB || (!!SUPABASE_URL && !!SUPABASE_KEY))
export const DEMO = !LIVE
export const APP_VERSION = __APP_VERSION__
export const BUILD_DATE = new Date(__BUILD_DATE__)
/** The one place the event's year lives. The names below follow from it; the server's event_settings row overrides them per campus. */
export const EVENT_YEAR = 2026
export const EVENT_NAME = 'Homecoming ' + EVENT_YEAR
/** What passes start with: GH26-7K4Q is the code, GH26:token is the QR text. */
export const PASS_PREFIX = 'GH' + String(EVENT_YEAR).slice(2)
/** Volunteer undo window. The server (push_batch) allows 120 s, so 60 s here is always accepted. */
export const UNDO_WINDOW_S = 60
export const MIN_BATCH_YEAR = 1984
export const MAX_BATCH_YEAR = EVENT_YEAR
export const MAX_CHILDREN = 6
/** Most kids the on-spot Register form takes. Same as the door limit for a volunteer. */
export const REGISTER_MAX_KIDS = 3
/** Most parents on one registration, in the guest list file and in the on-spot form. */
export const MAX_PARENTS = 2
/** Most spouses, kids, parents and siblings one pass can have counted at the campus's first stage (a spouse above the list counts as one more). A volunteer gets the small limit (with a reason above the guest list); an admin the large one. The server enforces the same numbers. */
export const DOOR_LIMITS = {
  volunteer: { spouse: 1, kids: 3, parents: 2, siblings: 3 },
  admin: { spouse: 1, kids: 50, parents: 50, siblings: 50 },
} as const

export interface Counter {
  code: string
  label: string
  /** 'gate' is the Event check-in counter; the codes are older than the screen words. */
  kind: 'verification' | 'security' | 'gate' | 'dinner'
  /** Retired counters can't be picked but keep their name on old scans. */
  active: boolean
}

/** Used until the phone has the server's list (see lib/counters.ts). Matches the counters table's defaults. */
export const BUILTIN_COUNTERS: Counter[] = [
  { code: 'VER-1', label: 'Verification 1', kind: 'verification', active: true },
  { code: 'VER-2', label: 'Verification 2', kind: 'verification', active: true },
  { code: 'SEC-1', label: 'Security 1', kind: 'security', active: true },
  { code: 'SEC-2', label: 'Security 2', kind: 'security', active: true },
  { code: 'GATE-1', label: 'Event check-in 1', kind: 'gate', active: true },
  { code: 'GATE-2', label: 'Event check-in 2', kind: 'gate', active: true },
  ...Array.from({ length: 10 }, (_, i): Counter => ({ code: 'DINNER-' + (i + 1), label: 'Dinner ' + (i + 1), kind: 'dinner', active: true })),
]

export const SCHOOLS = [
  'School of Technology',
  'School of Science',
  'School of Business',
  'School of Pharmacy',
  'School of Law',
  'School of Architecture',
  'GITAM Dental College',
]

/** "School of Technology" -> "Technology", "GITAM Dental College" -> "Dental" */
export const schoolShort = (s: string | null) => (s ?? '').replace(/^School of /, '').replace(/^GITAM /, '').replace(/ College$/, '')

export const REASONS_RAISE = ['Guest brought family', 'Guest list was wrong', 'Registered late']
export const REASONS_UNDO = ['Tapped by mistake', 'Wrong guest', 'Wrong number of people', 'Something else']
export const REASONS_RESOLVE = ['Different people, same number', 'Family sharing one phone', 'Checked with the guest']
export const REASONS_CORRECT = ['Duplicate while offline', 'Wrong guest', 'Scanned wrong pass', 'Guest left']
