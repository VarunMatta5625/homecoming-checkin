import { useMemo } from 'react'
import { useCampus } from './campus.ts'
import { BUILTIN_COUNTERS, type Counter } from './config.ts'
import { prefs } from './prefs.ts'
import { stagesOf } from './stage.ts'
import { createStore } from './store.ts'
import type { Checkpoint } from './types.ts'

/**
 * The counters of every stage. The database has a counters table; phones copy it on sync and keep the copy, so the
 * list works offline and before the first sync. Until then, and if the server's list is ever empty, the built-in list applies.
 */
export const countersStore = createStore<{ list: Counter[] }>({ list: BUILTIN_COUNTERS }, 'gh26.counterList2')

export const getCounters = () => countersStore.get().list
export const useCounters = () => countersStore.use().list
/** Counters people can pick today. Retired ones stay in the list so old scans still show their name. */
export const activeCounters = (list: Counter[]) => list.filter((c) => c.active)

export const counterLabel = (code: string) => getCounters().find((c) => c.code === code)?.label ?? code

/** The stage a counter belongs to. The counter kind 'gate' is the Event check-in stage. */
export const STAGE_OF_KIND: Record<Counter['kind'], Checkpoint> = { verification: 'verification', security: 'security', gate: 'entry', dinner: 'dinner' }
export const KIND_OF_STAGE: Record<Checkpoint, Counter['kind']> = { verification: 'verification', security: 'security', entry: 'gate', dinner: 'dinner' }

export function stageOfCounter(code: string | null | undefined, list: Counter[] = getCounters()): Checkpoint {
  const kind = list.find((c) => c.code === code)?.kind
  if (kind) return STAGE_OF_KIND[kind]
  return code?.startsWith('VER-') ? 'verification' : code?.startsWith('SEC-') ? 'security' : code?.startsWith('DINNER-') ? 'dinner' : 'entry'
}

/** The stage this phone works at, from the counter it chose. Falls back to Event check-in. */
export function useStage(): Checkpoint {
  const code = prefs.use().counter
  const list = useCounters()
  return useMemo(() => stageOfCounter(code, list), [code, list])
}

/** Where new guests are registered: only the campus's first stage, where a guest first comes in. `at` names that stage. */
export function useRegistration(): { allowed: boolean; at: Checkpoint } {
  const stage = useStage()
  const campus = useCampus()
  const at = stagesOf(campus)[0]!
  return { allowed: stage === at, at }
}

/** The counters this campus can use, by stage in running order (Verification and Security only where the campus has them). */
export function useCountersByStage(): { stage: Checkpoint; counters: Counter[] }[] {
  const list = useCounters()
  const campus = useCampus()
  return useMemo(() => stagesOf(campus).map((stage) => ({ stage, counters: list.filter((c) => KIND_OF_STAGE[stage] === c.kind) })), [list, campus])
}

const KINDS = new Set<string>(['verification', 'security', 'gate', 'dinner'])

/** Counters in natural order (Event check-in 2 before Event check-in 10), grouped by kind. */
function tidy(raw: Counter[]): Counter[] {
  return raw
    .filter((c) => c && typeof c.code === 'string' && c.code && typeof c.label === 'string' && KINDS.has(c.kind))
    .map((c) => ({ code: c.code, label: c.label, kind: c.kind, active: c.active !== false }))
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
}

/** Keep the server's list. A list with nothing pickable (empty, or every counter retired) is ignored rather than leaving the picker blank. */
export function setCounters(raw: Counter[]) {
  const list = tidy(raw)
  if (!list.some((c) => c.active)) return
  countersStore.set({ list })
}
