import { addKinds, headsOf, leftOf, NO_ONE, STAGES, type Kinds, type PartyState } from './state.ts'
import type { Checkpoint, Party } from './types.ts'

/** Stats are computed on the phone from the roster, so they cover only what this phone has heard about. No backend call. */

export interface Filter {
  years: number[]
  schools: string[]
}
export const NO_FILTER: Filter = { years: [], schools: [] }
export const filterOn = (f: Filter) => f.years.length > 0 || f.schools.length > 0

/** Schools are keyed by name; a guest with no school has the empty key. */
export const schoolKey = (s: string | null) => s ?? ''

export function matches(p: Party, f: Filter) {
  return (!f.years.length || f.years.includes(p.batchYear)) && (!f.schools.length || f.schools.includes(schoolKey(p.school)))
}

export interface Tally {
  exp: number
  arr: number
}

/** Whole percent. Never shows 100 until everyone is in, and never 0 once anyone is. */
export function pct(arr: number, exp: number) {
  if (exp <= 0) return 0
  const p = Math.round((arr / exp) * 100)
  if (arr < exp) return Math.min(99, Math.max(arr > 0 ? 1 : 0, p))
  return 100
}

/** Groups of one or two people say "1 of 2" instead of a bold percentage. */
export const isSmall = (exp: number) => exp > 0 && exp <= 2

/** 1 to 5 for the shading ramp: 1-19, 20-39, 40-59, 60-79, 80-100. */
export const bucket = (p: number) => (p >= 80 ? 5 : p >= 60 ? 4 : p >= 40 ? 3 : p >= 20 ? 2 : 1)

export const decadeOf = (year: number) => Math.floor(year / 10) * 10

/** "Technology" -> "Tech". Four letters at most so grid headers stay on one line. */
const SHORT: Record<string, string> = { Technology: 'Tech', Business: 'Bus', Science: 'Sci', Pharmacy: 'Phar', Law: 'Law', Dental: 'Dent', Architecture: 'Arch', Humanities: 'Hum', 'Medical Sciences': 'Med', Nursing: 'Nurs' }
export const schoolCode = (shortName: string) => SHORT[shortName] ?? shortName.slice(0, 4)

export interface Row {
  party: Party
  st: PartyState
}

export interface SchoolTally extends Tally {
  key: string
}
export interface YearTally extends Tally {
  year: number
}

const tally = <K,>(m: Map<K, Tally>, k: K, exp: number, arr: number) => {
  const t = m.get(k)
  if (t) {
    t.exp += exp
    t.arr += arr
  } else m.set(k, { exp, arr })
}

export interface Stats {
  expected: number
  arrived: number
  notArrived: number
  review: number
  years: YearTally[]
  schools: SchoolTally[]
  cell: Map<string, Tally>
  decades: { label: string; n: number }[]
  parking: { four: Tally; two: Tally }
  /** Real counts by kind: what was registered, and what each stage has counted so far. */
  kinds: { registered: Kinds; stages: Record<Checkpoint, Kinds> }
}

export const cellKey = (year: number, school: string) => year + '|' + school

export function computeStats(rows: Row[]): Stats {
  let expected = 0, arrived = 0, notArrived = 0, review = 0
  const years = new Map<number, Tally>()
  const schools = new Map<string, Tally>()
  const cell = new Map<string, Tally>()
  const decades = new Map<number, number>()
  const parking = { four: { exp: 0, arr: 0 }, two: { exp: 0, arr: 0 } }
  const kinds = { registered: NO_ONE, stages: { verification: NO_ONE, security: NO_ONE, entry: NO_ONE, dinner: NO_ONE } as Record<Checkpoint, Kinds> }

  for (const { party: p, st } of rows) {
    const exp = st.entitled
    const here = st.entered ? (st.headcount ?? 0) : 0
    expected += exp
    arrived += here
    // Counted for each kind, so an extra kid at the door never hides a spouse who did not come.
    notArrived += headsOf(leftOf(st.registered, st.stages.entry))
    if (st.needsReview) review++
    const k = schoolKey(p.school)
    tally(years, p.batchYear, exp, here)
    tally(schools, k, exp, here)
    tally(cell, cellKey(p.batchYear, k), exp, here)
    if (here) {
      decades.set(decadeOf(p.batchYear), (decades.get(decadeOf(p.batchYear)) ?? 0) + here)
    }
    const bin = p.parking === 'four_wheeler' ? parking.four : p.parking === 'two_wheeler' ? parking.two : null
    if (bin) {
      bin.exp++
      if (st.entered) bin.arr++
    }
    kinds.registered = addKinds(kinds.registered, st.registered)
    for (const cp of STAGES) {
      const s = st.stages[cp]
      kinds.stages[cp] = addKinds(kinds.stages[cp], { alumnus: s.alumnus, spouse: s.spouse, kids: s.kids, parents: s.parents, siblings: s.siblings })
    }
  }

  return {
    expected,
    arrived,
    notArrived,
    review,
    years: [...years].map(([year, t]) => ({ year, ...t })).sort((a, b) => a.year - b.year),
    schools: [...schools].map(([key, t]) => ({ key, ...t })).sort((a, b) => b.exp - a.exp),
    cell,
    decades: [...decades].sort((a, b) => a[0] - b[0]).map(([d, n]) => ({ label: d + 's', n })),
    parking,
    kinds,
  }
}

export type SplitBy = 'school' | 'department'
export const OTHER = 'Other'
/** The chart has this many shades, so it names this many groups at most. */
const SHADES = 6

export interface YearSplit extends YearTally {
  /** One entry for each of `groups`, in the same order. */
  parts: Tally[]
}

const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '')
/** The guest list spells degrees out; the desk types them short. Both are one degree. */
const DEGREES = new Map(
  Object.entries({
    'B.Tech': ['Bachelor of Engineering / Technology'],
    'M.Tech': ['Master of Technology'],
    BBA: ['Bachelor of Business Administration'],
    MBA: ['Master of Business Administration'],
    BCA: ['Bachelor of Computer Applications'],
    MCA: ['Master of Computer Applications'],
    'B.Sc': ['Bachelor of Science'],
    'M.Sc': ['Master of Science'],
    'B.Pharm': ['Bachelor of Pharmacy'],
    'B.Arch': ['Bachelor of Architecture'],
    PhD: ['Doctor of Philosophy', 'Doctor of Philosophy (Full Time)', 'Doctor of Philosophy (Part Time)'],
  }).flatMap(([short, long]) => [short, ...long].map((name) => [letters(name), short] as const)),
)

/** What the chart calls a department is the degree, without the branch: "B.Tech, Mechanical" is B.Tech. It comes from the course field. */
export function degreeOf(course: string | null) {
  const typed = (course ?? '').split(',')[0]!.replace(/\s+/g, ' ').trim()
  return DEGREES.get(letters(typed)) ?? typed
}

const groupOf = (p: Party, by: SplitBy) => (by === 'school' ? schoolKey(p.school) : degreeOf(p.course))

/**
 * Alumni registered and arrived at Event check-in (family not counted), per batch year (newest first), split by school or department.
 * The biggest groups over the whole roster are named; the rest, and guests with none, are counted as OTHER.
 */
export function yearSplit(rows: Row[], by: SplitBy): { groups: string[]; years: YearSplit[] } {
  const size = new Map<string, number>()
  for (const { party, st } of rows) {
    const k = groupOf(party, by)
    size.set(k, (size.get(k) ?? 0) + st.registered.alumnus)
  }
  // A course typed as "Other" belongs with the rest, not beside it under the same name.
  const named = [...size].filter(([k]) => k && k !== OTHER).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k)
  const fits = named.length <= SHADES && named.length === size.size
  const kept = fits ? named : named.slice(0, SHADES - 1)
  const groups = fits ? kept : [...kept, OTHER]

  const years = new Map<number, YearSplit>()
  for (const { party, st } of rows) {
    let y = years.get(party.batchYear)
    if (!y) years.set(party.batchYear, (y = { year: party.batchYear, exp: 0, arr: 0, parts: groups.map(() => ({ exp: 0, arr: 0 })) }))
    const at = kept.indexOf(groupOf(party, by))
    const part = y.parts[at < 0 ? groups.length - 1 : at]!
    const exp = st.registered.alumnus
    const arr = st.stages.entry.alumnus
    part.exp += exp
    part.arr += arr
    y.exp += exp
    y.arr += arr
  }
  return { groups, years: [...years.values()].sort((a, b) => b.year - a.year) }
}

/** Counts per year and per school over the whole roster, for the filter sheet. */
export function filterOptions(parties: Party[], expectedOf: (id: string) => number) {
  const years = new Map<number, number>()
  const schools = new Map<string, number>()
  for (const p of parties) {
    const n = expectedOf(p.id)
    years.set(p.batchYear, (years.get(p.batchYear) ?? 0) + n)
    const k = schoolKey(p.school)
    schools.set(k, (schools.get(k) ?? 0) + n)
  }
  return {
    years: [...years].sort((a, b) => a[0] - b[0]).map(([year, guests]) => ({ year, guests })),
    schools: [...schools].sort((a, b) => b[1] - a[1]).map(([key, guests]) => ({ key, guests })),
  }
}
