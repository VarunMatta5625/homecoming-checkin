import { useSyncExternalStore } from 'react'

/** Tiny external store, optionally persisted to localStorage. */
export function createStore<T extends object>(init: T, key?: string, clean?: (saved: T, init: T) => T) {
  let state: T = init
  /** Saved text to state: anything that is not an object is ignored, and `clean` drops values of the wrong type. */
  const parse = (raw: string): T => {
    const saved: unknown = JSON.parse(raw)
    if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) return init
    const merged = { ...init, ...saved } as T
    return clean ? clean(merged, init) : merged
  }
  if (key) {
    try {
      const raw = localStorage.getItem(key)
      if (raw) state = parse(raw)
    } catch {
      /* corrupt or unavailable storage: start from defaults */
    }
  }
  const subs = new Set<() => void>()
  const get = () => state
  const subscribe = (f: () => void) => {
    subs.add(f)
    return () => {
      subs.delete(f)
    }
  }
  const set = (patch: Partial<T>) => {
    state = { ...state, ...patch }
    if (key) {
      try {
        localStorage.setItem(key, JSON.stringify(state))
      } catch {
        /* storage full or blocked */
      }
    }
    subs.forEach((f) => f())
  }
  // Another tab changed the saved state (sign-out, counter, theme): follow it instead of overwriting it later.
  if (key) {
    addEventListener('storage', (e) => {
      if (e.key !== key || e.newValue == null) return
      try {
        state = parse(e.newValue)
        subs.forEach((f) => f())
      } catch {
        /* ignore a half-written value */
      }
    })
  }
  const use = () => useSyncExternalStore(subscribe, get)
  return { get, set, subscribe, use }
}
