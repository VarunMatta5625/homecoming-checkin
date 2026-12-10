import { backend } from '../backend/index.ts'
import { alumniStore, expireAlumni, refreshAlumni } from './alumni.ts'
import type { Cursors } from '../backend/types.ts'
import { APP_VERSION } from './config.ts'
import { db, finishWipe } from './db.ts'
import { DEFAULT_CAMPUS, getCampus, setCampus } from './campus.ts'
import { CAMPUSES } from './config.ts'
import { setCounters } from './counters.ts'
import { prefs } from './prefs.ts'
import { createStore } from './store.ts'
import type { PushResult } from './types.ts'

/** What the sync pill shows. 'online' comes from a real request, not navigator.onLine. */
export const net = createStore({ online: true, syncing: false })

let lastStamp = 0
/** Strictly increasing so outbox order == write order, even within one millisecond. */
export const nextStamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 1))

let flushing = false

/** Push the outbox in order, 50 at a time. accepted/duplicate leave the queue; rejected stay with the reason. */
export async function flush() {
  if (flushing || !net.get().online || prefs.get().wipePending || !prefs.get().session) return
  flushing = true
  net.set({ syncing: true })
  try {
    for (;;) {
      const items = await db.outbox
        .orderBy('createdAt')
        .filter((i) => !i.lastError)
        .limit(50)
        .toArray()
      if (!items.length) break
      let results: PushResult[]
      try {
        results = await backend.pushBatch(items)
      } catch {
        await db.outbox.bulkPut(items.map((i) => ({ ...i, attempts: i.attempts + 1 })))
        net.set({ online: false })
        break
      }
      await db.transaction('rw', db.outbox, db.events, async () => {
        for (const r of results) {
          if (r.status === 'rejected') {
            await db.outbox.update(r.id, { lastError: r.reason })
            await db.events.update(r.id, { refused: r.reason }) // stops counting on this phone; no-op for a guest row
          } else {
            await db.outbox.delete(r.id)
            await db.events.update(r.id, { refused: null })
          }
        }
      })
      prefs.set({ lastSyncAt: Date.now() })
      if (results.every((r) => r.status === 'rejected')) break
    }
  } finally {
    flushing = false
    net.set({ syncing: false })
  }
}

export async function checkOnline() {
  const online = await backend.ping()
  net.set({ online })
  if (online) void syncCycle()
  return online
}

/** Fetch everything that changed after `from` and keep it. From zero, that is every guest and scan. */
async function bringIn(from: Cursors) {
  const snap = await backend.fetchChanges!(from)
  // The person may have signed out while the request was in flight: never write after the wipe.
  if (!prefs.get().session || prefs.get().wipePending) return
  if (snap.parties.length || snap.events.length) {
    await db.transaction('rw', db.parties, db.events, async () => {
      await db.parties.bulkPut(snap.parties)
      await db.events.bulkPut(snap.events)
    })
  }
  if (snap.cursors) prefs.set({ partyCursor: snap.cursors.party, eventCursor: snap.cursors.event, lastSyncAt: Date.now() })
  // The server answered: this account works again (an admin switched it back on).
  if (prefs.get().accessRemoved) prefs.set({ accessRemoved: false })
}

/** One download of guests and scans at a time, so an older answer never lands on top of a newer one. */
let pulling: Promise<void> | null = null
const startPull = (from: Cursors) => (pulling = bringIn(from).finally(() => (pulling = null)))

/** Bring in what other phones did (live mode). Safe to fail: the next cycle tries again. */
async function pull() {
  const p = prefs.get()
  if (!backend.fetchChanges || pulling || p.wipePending || !p.session || !p.rosterAt) return
  try {
    await startPull({ party: p.partyCursor, event: p.eventCursor })
  } catch {
    /* offline or session ended */
  }
}

/** Reports items still waiting to be sent. Ones the server refused will never be sent, so they are not counted (an admin's flush looks at this number). */
async function heartbeat() {
  const p = prefs.get()
  if (!backend.heartbeat || !p.session || p.wipePending) return
  try {
    await backend.heartbeat({ deviceId: p.deviceId, counter: p.counter, pending: await db.outbox.filter((i) => !i.lastError).count(), appVersion: APP_VERSION })
  } catch {
    /* best effort */
  }
}

let countersAt = 0
const COUNTERS_EVERY_MS = 10 * 60000
/** Copy the server's counter list (a dozen rows). Every ten minutes is plenty; the built-in list covers until then. */
async function refreshCounters() {
  const p = prefs.get()
  if (!backend.listCounters || !p.session || p.wipePending || Date.now() - countersAt < COUNTERS_EVERY_MS) return
  countersAt = Date.now()
  try {
    setCounters(await backend.listCounters())
  } catch {
    countersAt = 0 // try again next cycle
  }
}

let campusAt = 0
/** The campus settings change once or twice before the event; every ten minutes is plenty. The saved copy covers until then. */
async function refreshCampus() {
  const p = prefs.get()
  if (!backend.getSettings || !p.session || p.wipePending || Date.now() - campusAt < COUNTERS_EVERY_MS) return
  campusAt = Date.now()
  try {
    setCampus(await backend.getSettings())
  } catch {
    campusAt = 0
  }
}

export async function syncCycle() {
  // Settings and counters are small and decide what the screens show, so they go before the roster download.
  void refreshCampus()
  void refreshCounters()
  // Unsent scans go first: finding out the login was replaced removes this phone's token, and then nothing more can be sent.
  await flush()
  if (await sessionReplaced()) return
  await pull()
  void heartbeat()
  void refreshAlumni() // after the roster, and never waited for: scanning does not depend on it
}

let checkedAt = 0
const SESSION_CHECK_MS = 10000
/** Another device signed in to this account: this phone is signed out (its scans were just sent, or wait for the next sign-in here). */
async function sessionReplaced() {
  const p = prefs.get()
  if (!backend.checkSession || !p.session || p.wipePending || p.sessionExpired) return false
  if (p.replaced) return true
  if (Date.now() - checkedAt < SESSION_CHECK_MS) return false
  checkedAt = Date.now()
  try {
    if ((await backend.checkSession()) !== 'replaced') return false
  } catch {
    return false
  }
  if (prefs.get().session) prefs.set({ replaced: true, sessionExpired: false })
  return true
}

/** Signing in at (or switching to) a campus: show its name and a fresh online check at once, and fetch its settings now, not at the next ten-minute mark. */
function onCampusChosen(code: string | null) {
  const c = CAMPUSES.find((x) => x.code === code)
  if (!c) return
  if (getCampus().code !== c.code) setCampus({ ...DEFAULT_CAMPUS, code: c.code as typeof DEFAULT_CAMPUS.code, name: c.name })
  campusAt = 0
  countersAt = 0
  void checkOnline()
}

let refreshing: Promise<void> | null = null
/**
 * The person tapped the sync pill and asked for everything again. Unsent changes go first, and nothing saved on the phone
 * is dropped before its replacement has arrived. Throws, in words for the screen, when something could not be fetched.
 */
export function refreshAll() {
  return (refreshing ??= everything().finally(() => (refreshing = null)))
}

async function everything() {
  if (prefs.get().sessionExpired) throw new Error('Your session ended. Sign in again, then refresh.')
  const online = await backend.ping()
  net.set({ online })
  if (!online) throw new Error('No signal. Nothing changed. Try again when this phone is online.')
  await flush()
  if (await sessionReplaced()) return
  // A full download would put the server's older copy of a guest over a change that has not reached it.
  if (await db.outbox.filter((i) => !i.lastError).count()) throw new Error('Some changes are still waiting to send. Try again in a moment.')
  campusAt = 0
  countersAt = 0
  await Promise.all([refreshCampus(), refreshCounters()])
  if (backend.fetchChanges) {
    while (pulling) await pulling.catch(() => {})
    await startPull({ party: 0, event: 0 }).catch(() => {
      throw new Error('The guest list could not be downloaded. What was on this phone is still here.')
    })
  }
  await refreshAlumni(true)
  const alumni = alumniStore.get().error
  if (alumni) throw new Error('Guests and scans are up to date, but the alumni list is not: ' + alumni)
}

/** Retry items the server rejected earlier. */
export async function retryFailed() {
  await db.outbox.toCollection().modify({ lastError: null })
  await checkOnline()
}

let started = false
/** Triggers: app open, online/offline events, tab visible, every 15 s, and after each action. */
export function startSync() {
  if (started) return
  started = true
  void finishWipe()
  const check = () => {
    void expireAlumni() // before the online check: an old copy is deleted with or without signal
    void checkOnline()
  }
  let lastCampus = prefs.get().campusCode
  prefs.subscribe(() => {
    const code = prefs.get().campusCode
    if (code !== lastCampus) { lastCampus = code; onCampusChosen(code) }
  })
  addEventListener('online', check)
  addEventListener('offline', check)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check())
  setInterval(check, 15000)
  check()
}

export const kickSync = () => void flush()

/**
 * For screens that show other phones' work (Stats, the audit log): a sync cycle every few seconds while the screen is open,
 * so a scan another phone just made shows up in seconds rather than at the next 15-second check. Returns the stop function.
 */
export function syncWhileOpen(ms = 5000) {
  const t = setInterval(() => {
    if (net.get().online && document.visibilityState === 'visible') void syncCycle()
  }, ms)
  return () => clearInterval(t)
}
