import { backend } from '../backend/index.ts'
import { alumniDb } from './db.ts'
import { prefs } from './prefs.ts'
import { plain } from './search.ts'
import { degreeOf } from './stats.ts'
import { createStore } from './store.ts'
import type { Campus } from './campus.ts'
import type { AlumniRow } from './types.ts'

/** The campus alumni directory on this phone: downloaded in the background after sign-in, deleted after a day. */

export const ALUMNI_TTL_MS = 24 * 3600000
const RETRY_MS = 10 * 60000

export interface Alumnus {
  id: number
  regd: string
  name: string
  batchYear: number | null
  school: string
  /** "B.Tech, CSE": the degree, then the branch. The same shape as a guest's course. */
  course: string
  degree: string
  department: string
  mobileLast4: string
  /** Only on results of a search of every campus: VSKP, BLR, HYD, or blank when the university did not say. */
  campus?: string
  /** Prepared once for searching. */
  find: string
  code: string
}

export interface AlumniState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** Rows fetched so far while loading. */
  fetched: number
  error: string | null
  /** Sorted by name. null until something asks to see it (openAlumni). */
  list: Alumnus[] | null
}
const EMPTY: AlumniState = { status: 'idle', fetched: 0, error: null, list: null }
export const alumniStore = createStore<AlumniState>(EMPTY)

export function prepare(rows: AlumniRow[]): Alumnus[] {
  // Courses repeat across tens of thousands of people: work each one out once. Plain-letter names skip the accent stripping.
  const courses = new Map<string, { degree: string; course: string }>()
  const courseOf = (raw: string) => {
    let c = courses.get(raw)
    if (!c) {
      const [first = '', ...rest] = raw.split(',').map((x) => x.trim())
      const degree = degreeOf(first) ?? ''
      courses.set(raw, (c = { degree, course: [degree, ...rest].filter(Boolean).join(', ') }))
    }
    return c
  }
  const simple = /^[A-Za-z0-9.]+( [A-Za-z0-9.]+)*$/
  return rows
    .map(([id, regd, name, batchYear, school, rawCourse, department, mobileLast4, campus]) => {
      const { degree, course } = courseOf(rawCourse)
      return { id, regd, name, batchYear, school, course, degree, department, mobileLast4, campus, find: simple.test(name) ? name.toLowerCase() : plain(name), code: regd.toLowerCase() }
    })
    .sort((a, b) => (a.find < b.find ? -1 : a.find > b.find ? 1 : a.id - b.id))
}

export interface AlumniFilter {
  year: number | null
  school: string | null
  degree: string | null
  department: string | null
}
export const NO_FILTER: AlumniFilter = { year: null, school: null, degree: null, department: null }

export const CAMPUS_NAME: Record<string, string> = { VSKP: 'Visakhapatnam', BLR: 'Bengaluru', HYD: 'Hyderabad', '': 'Campus not listed' }

/** Enough typed to ask the server about every campus: 3 letters, or 4 digits. */
export const enoughToSearch = (q: string) => {
  const t = q.replace(/\s/g, '')
  return /^\+?[\d-]+$/.test(t) ? t.replace(/\D/g, '').length >= 4 : t.length >= 3
}

/**
 * What in this phone's list matches the search box and the filters. Words must all be in the name (any order), or what was typed is (part of) a
 * registration number. Digits also match the last 4 of the mobile: type the 4, or the whole number. The list is already in
 * name order, so nothing is sorted here.
 */
export function searchAlumni(list: Alumnus[], query: string, f: AlumniFilter, limit: number) {
  const q = plain(query)
  const words = q ? q.split(' ') : []
  // A registration number has digits in it: don't look through them for a name.
  const typed = q.replace(/\s/g, '')
  const code = typed.length >= 4 && /\d/.test(typed) ? typed : null
  const digits = /^\+?[\d\s-]+$/.test(q) ? q.replace(/\D/g, '') : ''
  const last4 = digits.length === 4 || digits.length >= 10 ? digits.slice(-4) : null
  const shown: Alumnus[] = []
  let total = 0
  for (const a of list) {
    if (f.year !== null && a.batchYear !== f.year) continue
    if (f.school !== null && a.school !== f.school) continue
    if (f.degree !== null && a.degree !== f.degree) continue
    if (f.department !== null && a.department !== f.department) continue
    if (q) {
      let named = true
      for (let i = 0; named && i < words.length; i++) named = a.find.includes(words[i]!)
      if (!named && !(last4 !== null && a.mobileLast4 === last4) && !(code !== null && a.code.includes(code))) continue
    }
    total++
    if (shown.length < limit) shown.push(a)
  }
  return { total, shown }
}

/** A whole mobile number or email address: worth asking the server for the exact person. */
export const wholeContact = (q: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q.trim()) || (/^\+?[\d\s-]+$/.test(q.trim()) && q.replace(/\D/g, '').length >= 10)

/** What the on-spot form can take from an alumnus. Anything this campus's form would not accept is left for the volunteer. */
export function prefillFrom(a: Alumnus, campus: Pick<Campus, 'schools' | 'minBatchYear' | 'maxBatchYear'>) {
  return {
    name: a.name,
    batchYear: a.batchYear !== null && a.batchYear >= campus.minBatchYear && a.batchYear <= campus.maxBatchYear ? a.batchYear : null,
    school: campus.schools.includes(a.school) ? a.school : null,
    course: a.course.slice(0, 200),
  }
}

/** Counts up on every wipe, so a download that was under way does not write its rows back. */
let generation = 0
let running: Promise<void> | null = null
let failedAt = 0

export async function wipeAlumni() {
  generation++
  failedAt = 0
  alumniStore.set(EMPTY)
  await alumniDb.list.clear()
}

/** Who may hold the list right now: a signed-in, still-allowed person. */
const holder = () => {
  const p = prefs.get()
  return p.session && !p.wipePending && !p.accessRemoved && !p.replaced ? p.session.actorId + '|' + (p.campusCode ?? '') : null
}

/**
 * Is there a usable saved copy? One that is a day old, or from another campus or account, is deleted on the spot. Reads only
 * the small record: this runs at every sync check, on phones that are busy scanning.
 */
async function saved() {
  const meta = await alumniDb.list.get('meta')
  if (meta?.key !== 'meta') return false
  if (meta.campus === holder() && Date.now() - meta.at < ALUMNI_TTL_MS) return true
  await wipeAlumni()
  return false
}

/** The saved rows in memory, when there is a usable copy and nothing is loaded yet. */
async function load() {
  if (!(await saved())) return false
  if (!alumniStore.get().list) {
    const row = await alumniDb.list.get('list')
    if (row?.key === 'list') alumniStore.set({ status: 'ready', error: null, list: prepare(row.rows) })
  }
  return true
}

/** Deletes an expired copy. Needs no signal. A closed app cannot run anything: it happens the next time the app is open. */
export async function expireAlumni() {
  await saved()
}

/**
 * Downloads the list when this phone has none; `force` downloads it again, keeping the saved copy until the new one has
 * arrived. Never throws (a failure is left in the store's `error`) and never holds anything else up.
 */
export async function refreshAlumni(force = false) {
  // One at a time. A forced one waits its turn: the one under way may only be finding a saved copy.
  while (running) {
    if (!force) return
    await running
  }
  running = download(force).finally(() => (running = null))
  await running
}

async function download(force: boolean) {
  const who = holder()
  if (!who || !prefs.get().rosterAt || !backend.fetchAlumni) return
  if (!force && Date.now() - failedAt < RETRY_MS) return
  try {
    if ((await saved()) && !force) return
    const started = generation
    alumniStore.set({ status: 'loading', fetched: 0, error: null })
    const rows = await backend.fetchAlumni((fetched) => started === generation && alumniStore.set({ fetched }))
    if (started !== generation || holder() !== who) return
    // Nothing is saved, so the phone asks again later instead of holding an empty list for a day.
    if (!rows.length) throw new Error('No alumni are loaded for this campus yet.')
    await alumniDb.list.bulkPut([{ key: 'list', rows }, { key: 'meta', campus: who, at: Date.now() }])
    failedAt = 0
    alumniStore.set({ status: 'ready', error: null, list: alumniStore.get().list ? prepare(rows) : null })
  } catch (e) {
    failedAt = Date.now()
    const error = e instanceof Error ? e.message : 'The download failed'
    // A copy that is still good stays on screen; only a phone with nothing shows the failure there.
    const kept = (await alumniDb.list.get('meta')) !== undefined
    alumniStore.set({ status: !kept ? 'error' : alumniStore.get().list ? 'ready' : 'idle', error })
  }
}

/** For the screen: put the saved copy in memory, downloading it first if there is none. */
export async function openAlumni(force = false) {
  if (await load()) return
  await refreshAlumni(force)
  await load()
}

// Signed out, switched off, replaced or moved campus: the list goes at once, even while unsent scans keep the rest of the phone's data.
let had = holder()
prefs.subscribe(() => {
  const now = holder()
  if (had && now !== had) void wipeAlumni()
  had = now
})
