import { newId } from './ids.ts'
import { createStore } from './store.ts'
import type { Session } from './types.ts'

export interface Prefs {
  deviceId: string
  /** Counter code, e.g. GATE-2. Saved with every scan. */
  counter: string | null
  theme: 'auto' | 'light' | 'dark'
  bigText: boolean
  session: Session | null
  /** Which campus project this phone works with (hub sign-in only). Set when sign-in finds the campus; cleared on sign-out. */
  campusCode: string | null
  sessionExpired: boolean
  /** The server says this account was switched off or removed. The phone signs out (it asks first when scans are unsent). */
  accessRemoved: boolean
  /** This account signed in on another device, which signed this one out. Unsent scans stay until the person signs in again here. */
  replaced: boolean
  /** When the roster was last downloaded or refreshed. Null until the first download finishes. */
  rosterAt: number | null
  lastSyncAt: number | null
  cameraAsked: boolean
  /** Chose "Not now, I'll type codes". Kept across refreshes and sign-ins, so the browser's camera prompt doesn't come back by itself. */
  cameraDeclined: boolean
  /** Menu setting: show the switch-camera button on Scan. */
  cameraSwitch: boolean
  /** Camera picked with the switch button on Scan. Null: the main back camera. */
  cameraId: string | null
  /** Demo only: pretend there is no network. */
  demoOffline: boolean
  /** Sign-out finished but the local data wipe has not. Retried on every start; nothing syncs meanwhile. */
  wipePending: boolean
  /** Server positions already pulled (live mode). */
  partyCursor: number
  eventCursor: number
}

const defaults: Prefs = {
  deviceId: newId(),
  counter: null,
  theme: 'auto',
  bigText: false,
  session: null,
  campusCode: null,
  sessionExpired: false,
  accessRemoved: false,
  replaced: false,
  rosterAt: null,
  lastSyncAt: null,
  cameraAsked: false,
  cameraDeclined: false,
  cameraSwitch: false,
  cameraId: null,
  demoOffline: false,
  wipePending: false,
  partyCursor: 0,
  eventCursor: 0,
}

const ROLES = ['volunteer', 'staff', 'admin', 'dev']
const isSession = (v: unknown): v is Session => {
  const s = v as Session | null
  return !!s && typeof s === 'object' && typeof s.actorId === 'string' && typeof s.email === 'string' && typeof s.name === 'string' && ROLES.includes(s.role)
}

const NULLABLE_TEXT = ['counter', 'campusCode', 'cameraId']
const NULLABLE_TIME = ['rosterAt', 'lastSyncAt']

/** Saved prefs can be damaged or edited by hand. Keep a value only when it has the right type; otherwise use the default. */
function cleanPrefs(p: Prefs, init: Prefs): Prefs {
  const out: Record<string, unknown> = { ...p }
  const was = p as unknown as Record<string, unknown>
  for (const [k, d] of Object.entries(init)) {
    const v = was[k]
    if (k === 'session') continue
    const ok = NULLABLE_TEXT.includes(k) ? v === null || typeof v === 'string'
      : NULLABLE_TIME.includes(k) ? v === null || typeof v === 'number'
      : typeof v === typeof d
    if (!ok) out[k] = d
  }
  const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
  out.partyCursor = count(p.partyCursor)
  out.eventCursor = count(p.eventCursor)
  if (!isSession(p.session)) out.session = null
  if (!['auto', 'light', 'dark'].includes(p.theme)) out.theme = 'auto'
  return out as unknown as Prefs
}

export const prefs = createStore<Prefs>(defaults, 'gh26.prefs', cleanPrefs)

// Persist the device id on first run, and replace an old one that is not a UUID (the database needs a real UUID).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
prefs.set({ deviceId: UUID.test(prefs.get().deviceId) ? prefs.get().deviceId : newId() })

export function applyAppearance() {
  const p = prefs.get()
  const dark = p.theme === 'dark' || (p.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.documentElement.classList.toggle('xl', p.bigText)
}
