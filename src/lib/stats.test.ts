import { beforeEach, describe, expect, it } from 'vitest'
import { ev, legacyDinner, MIN, party, resetIds, rowsOf, T0, voidOf } from '../test/fixtures.ts'
import { BUILTIN_COUNTERS as COUNTERS } from './config.ts'
import { NO_ONE, type Kinds } from './state.ts'
import { arrivalSeries, bucket, cellKey, computeStats, decadeOf, filterOn, filterOptions, gateRows, isSmall, matches, NO_FILTER, pct, schoolCode, schoolKey } from './stats.ts'

beforeEach(resetIds)

const tri = (k: Kinds) => [k.alumnus, k.spouse, k.kids]

describe('pct', () => {
  it('is 0 when nobody is expected', () => {
    expect(pct(0, 0)).toBe(0)
    expect(pct(5, 0)).toBe(0)
    expect(pct(0, -3)).toBe(0)
  })
  it('rounds to a whole percent', () => {
    expect(pct(1, 3)).toBe(33)
    expect(pct(2, 3)).toBe(67)
    expect(pct(1, 2)).toBe(50)
  })
  it('never shows 0 once anyone has arrived', () => {
    expect(pct(1, 1000)).toBe(1)
    expect(pct(0, 1000)).toBe(0)
  })
  it('never shows 100 until everyone is in', () => {
    expect(pct(996, 1000)).toBe(99)
    expect(pct(999, 1000)).toBe(99)
    expect(pct(1000, 1000)).toBe(100)
  })
  it('shows 100 when more arrive than expected', () => {
    expect(pct(5, 3)).toBe(100)
  })
})

describe('small groups, buckets, decades, school codes', () => {
  it('treats groups of one or two as small', () => {
    expect([0, 1, 2, 3].map(isSmall)).toEqual([false, true, true, false])
  })
  it('maps percent to the five shading steps at their edges', () => {
    const edges: [number, number][] = [[1, 1], [19, 1], [20, 2], [39, 2], [40, 3], [59, 3], [60, 4], [79, 4], [80, 5], [100, 5]]
    for (const [p, b] of edges) expect(bucket(p), p + '%').toBe(b)
  })
  it('finds the decade of a batch year', () => {
    expect([1984, 1990, 1999, 2000, 2009, 2026].map(decadeOf)).toEqual([1980, 1990, 1990, 2000, 2000, 2020])
  })
  it('shortens every school the app knows, and falls back to four letters', () => {
    expect(schoolCode('Technology')).toBe('Tech')
    expect(schoolCode('Dental')).toBe('Dent')
    expect(schoolCode('Architecture')).toBe('Arch')
    expect(schoolCode('Pharmacy')).toBe('Phar')
    expect(schoolCode('Kinesiology')).toBe('Kine')
    expect(schoolCode('')).toBe('')
  })
  it('keys a missing school as the empty string', () => {
    expect(schoolKey(null)).toBe('')
    expect(schoolKey('School of Law')).toBe('School of Law')
    expect(cellKey(2010, '')).toBe('2010|')
  })
})

describe('filter', () => {
  const a = party({ batchYear: 2010, school: 'School of Law' })
  const b = party({ batchYear: 2012, school: null })
  it('is off when empty', () => {
    expect(filterOn(NO_FILTER)).toBe(false)
    expect(filterOn({ years: [2010], schools: [] })).toBe(true)
    expect(filterOn({ years: [], schools: [''] })).toBe(true)
  })
  it('passes everyone when empty', () => {
    expect(matches(a, NO_FILTER) && matches(b, NO_FILTER)).toBe(true)
  })
  it('ORs inside a list and ANDs across lists', () => {
    expect(matches(a, { years: [2010, 2012], schools: [] })).toBe(true)
    expect(matches(b, { years: [2010], schools: [] })).toBe(false)
    expect(matches(a, { years: [2010], schools: ['School of Law'] })).toBe(true)
    expect(matches(a, { years: [2012], schools: ['School of Law'] })).toBe(false)
    expect(matches(a, { years: [2010], schools: ['School of Science'] })).toBe(false)
  })
  it('matches a guest with no school on the empty key only', () => {
    expect(matches(b, { years: [], schools: [''] })).toBe(true)
    expect(matches(b, { years: [], schools: ['School of Law'] })).toBe(false)
    expect(matches(a, { years: [], schools: [''] })).toBe(false)
  })
})

describe('computeStats: empty', () => {
  it('returns zeros and empty lists', () => {
    const s = computeStats([])
    expect([s.guests, s.parties, s.expected, s.arrived, s.notArrived, s.review]).toEqual([0, 0, 0, 0, 0, 0])
    expect(s.years).toEqual([])
    expect(s.schools).toEqual([])
    expect(s.decades).toEqual([])
    expect(s.campusSchools).toEqual([])
    expect(s.cell.size).toBe(0)
    expect(s.parking).toEqual({ four: { exp: 0, arr: 0 }, two: { exp: 0, arr: 0 } })
    expect(s.kinds).toEqual({ registered: NO_ONE, stages: { security: NO_ONE, entry: NO_ONE, dinner: NO_ONE } })
    expect(s.walkIns).toEqual({ parties: 0, people: 0 })
  })
})

describe('computeStats: a small event', () => {
  // p1 family of 4 (alumnus, spouse, 2 kids), 3 came. p2 alone, not here. p3 walk-in party of 2, both here, 4-wheeler.
  const p1 = party({ batchYear: 2010, school: 'School of Technology', spouse: 'yes', children: 2, parking: 'two_wheeler' })
  const p2 = party({ batchYear: 2010, school: 'School of Science' })
  const p3 = party({ batchYear: 2015, school: null, source: 'onspot', children: 1, parking: 'four_wheeler' })
  const events = [
    ev(p1.id, 'entry', 3, T0 + MIN),
    ev(p3.id, 'entry', 2, T0 + 5 * MIN, { counter: 'GATE-2' }),
  ]
  const s = computeStats(rowsOf([p1, p2, p3], events))

  it('totals', () => {
    expect(s.parties).toBe(3)
    expect(s.expected).toBe(4 + 1 + 2)
    expect(s.guests).toBe(s.expected)
    expect(s.arrived).toBe(5)
    expect(s.notArrived).toBe(2)
  })
  it('groups by year and by school', () => {
    expect(s.years).toEqual([{ year: 2010, exp: 5, arr: 3 }, { year: 2015, exp: 2, arr: 2 }])
    expect(s.schools.map((x) => x.key)).toEqual(['School of Technology', '', 'School of Science'])
    expect(s.schools[0]).toEqual({ key: 'School of Technology', exp: 4, arr: 3 })
    expect(s.schools.find((x) => x.key === '')).toEqual({ key: '', exp: 2, arr: 2 })
  })
  it('fills the year by school grid, with the empty key for no school', () => {
    expect(s.cell.get(cellKey(2010, 'School of Technology'))).toEqual({ exp: 4, arr: 3 })
    expect(s.cell.get(cellKey(2010, 'School of Science'))).toEqual({ exp: 1, arr: 0 })
    expect(s.cell.get(cellKey(2015, ''))).toEqual({ exp: 2, arr: 2 })
    expect(s.cell.get(cellKey(2015, 'School of Law'))).toBeUndefined()
  })
  it('counts people on campus by decade and school', () => {
    expect(s.decades).toEqual([{ label: '2010s', n: 5 }])
    expect(s.campusSchools).toEqual([{ key: 'School of Technology', n: 3 }, { key: '', n: 2 }])
  })
  it('counts parking by vehicle, once per party, arrived only when the party entered', () => {
    expect(s.parking).toEqual({ four: { exp: 1, arr: 1 }, two: { exp: 1, arr: 1 } })
  })
  it('counts walk-ins by people and parties', () => {
    expect(s.walkIns).toEqual({ parties: 1, people: 2 })
  })
  it('counts registered and arrived by kind: alumni, spouses, kids', () => {
    expect(tri(s.kinds.registered)).toEqual([3, 1, 3])
    expect(tri(s.kinds.stages.entry)).toEqual([2, 1, 2])
  })
  it('sorts years ascending and schools by expected, largest first', () => {
    expect(s.years.map((y) => y.year)).toEqual([2010, 2015])
    for (let i = 1; i < s.schools.length; i++) expect(s.schools[i - 1]!.exp).toBeGreaterThanOrEqual(s.schools[i]!.exp)
  })
})

describe('computeStats: party edge cases', () => {
  it('expects the party size on the pass', () => {
    const p = party({ spouse: 'yes', children: 2 })
    const s = computeStats(rowsOf([p], []))
    expect(s.expected).toBe(4)
    expect(tri(s.kinds.registered)).toEqual([1, 1, 2])
  })
  it('treats "maybe" as a spouse slot', () => {
    const p = party({ spouse: 'maybe' })
    expect(p.partySize).toBe(2)
    expect(tri(computeStats(rowsOf([p], [])).kinds.registered)).toEqual([1, 1, 0])
  })
  it('puts children first when there is no spouse', () => {
    const p = party({ children: 2 })
    const e = ev(p.id, 'entry', 2, T0)
    const k = computeStats(rowsOf([p], [e])).kinds
    expect([tri(k.registered), tri(k.stages.entry)]).toEqual([[1, 0, 2], [1, 0, 1]])
  })
  it('counts more arrivals than expected without breaking the split or notArrived', () => {
    const p = party({ children: 1 })
    const e = ev(p.id, 'entry', 4, T0)
    const s = computeStats(rowsOf([p], [e]))
    expect(s.arrived).toBe(4)
    expect(s.notArrived).toBe(0)
    expect(tri(s.kinds.stages.entry)).toEqual([1, 0, 3])
  })
  it('does not count a party that has not entered as arrived, even if parked', () => {
    const p = party({ parking: 'four_wheeler' })
    const s = computeStats(rowsOf([p], []))
    expect(s.parking.four).toEqual({ exp: 1, arr: 0 })
    expect(s.arrived).toBe(0)
  })
  it('does not count a walk-in that has not entered', () => {
    const p = party({ source: 'onspot' })
    expect(computeStats(rowsOf([p], [])).walkIns).toEqual({ parties: 0, people: 0 })
  })
  it('ignores parking "none"', () => {
    const s = computeStats(rowsOf([party()], []))
    expect(s.parking).toEqual({ four: { exp: 0, arr: 0 }, two: { exp: 0, arr: 0 } })
  })
})

describe('computeStats: scans and corrections', () => {
  it('adds up a party that came in parts', () => {
    const p = party({ children: 3 })
    const a = ev(p.id, 'entry', 2, T0, { alumnus: 1, spouse: 0, kids: 1 })
    const b = ev(p.id, 'entry', 2, T0 + 10 * MIN, { counter: 'GATE-2', alumnus: 0, spouse: 0, kids: 2 })
    const s = computeStats(rowsOf([p], [a, b]))
    expect(s.arrived).toBe(4)
  })
  it('drops a voided entry and then counts the party as not arrived', () => {
    const p = party()
    const a = ev(p.id, 'entry', 1, T0)
    const evs = [a, voidOf(a, T0 + MIN)]
    const s = computeStats(rowsOf([p], evs))
    expect(s.arrived).toBe(0)
    expect(s.notArrived).toBe(1)
  })
  it('flags review for possible duplicates only', () => {
    const dup = party({ possibleDuplicateOf: 'x' })
    const fine = party()
    const twice = party()
    const evs = [ev(fine.id, 'entry', 1, T0), ev(twice.id, 'entry', 1, T0), ev(twice.id, 'entry', 1, T0 + MIN, { counter: 'GATE-2' })]
    expect(computeStats(rowsOf([dup, fine, twice], evs)).review).toBe(1)
  })
  it('ignores dinner scans the shared database may still hold', () => {
    const p = party({ children: 1 })
    const noEntry = party()
    const evs = [ev(p.id, 'entry', 2, T0), legacyDinner(p.id, 2, T0 + 30 * MIN), legacyDinner(noEntry.id, 1, T0)]
    const s = computeStats(rowsOf([p, noEntry], evs))
    expect(s.arrived).toBe(2)
    expect(s.review).toBe(0)
  })
})

describe('computeStats: invariants over random events', () => {
  // Seeded so a failure reproduces.
  const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
  const schools = ['School of Technology', 'School of Science', 'School of Law', null]
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it('seed ' + seed, () => {
      const r = rng(seed)
      const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)]!
      const parties = Array.from({ length: 60 }, () =>
        party({
          batchYear: pick([1990, 1999, 2005, 2010, 2010, 2015, 2024]),
          school: pick(schools),
          spouse: pick(['no', 'yes', 'maybe'] as const),
          children: Math.floor(r() * 4),
          source: r() < 0.2 ? 'onspot' : 'booked',
          parking: pick(['none', 'two_wheeler', 'four_wheeler'] as const),
        }),
      )
      const events = parties.flatMap((p) => {
        const out = []
        if (r() < 0.6) {
          const e = ev(p.id, 'entry', 1 + Math.floor(r() * 5), T0 + Math.floor(r() * 180) * MIN)
          out.push(e)
          if (r() < 0.15) out.push(voidOf(e, e.clientAt + MIN))
        }
        if (r() < 0.4) out.push(legacyDinner(p.id, 1 + Math.floor(r() * 3), T0 + Math.floor(r() * 180) * MIN))
        return out
      })
      const s = computeStats(rowsOf(parties, events))
      const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
      expect(sum(s.years.map((y) => y.exp))).toBe(s.expected)
      expect(sum(s.years.map((y) => y.arr))).toBe(s.arrived)
      expect(sum(s.schools.map((y) => y.exp))).toBe(s.expected)
      expect(sum(s.schools.map((y) => y.arr))).toBe(s.arrived)
      expect(sum([...s.cell.values()].map((c) => c.exp))).toBe(s.expected)
      expect(sum([...s.cell.values()].map((c) => c.arr))).toBe(s.arrived)
      expect(sum(s.decades.map((d) => d.n))).toBe(s.arrived)
      expect(sum(s.campusSchools.map((d) => d.n))).toBe(s.arrived)
      expect(sum(tri(s.kinds.registered))).toBe(s.expected)
      expect(sum(tri(s.kinds.stages.entry))).toBe(s.arrived)
      expect(s.notArrived).toBe(Math.max(0, s.expected - s.arrived))
      expect(s.walkIns.people).toBeLessThanOrEqual(s.arrived)
      expect(s.parking.four.arr).toBeLessThanOrEqual(s.parking.four.exp)
      expect(s.parking.two.arr).toBeLessThanOrEqual(s.parking.two.exp)
      for (const v of [...tri(s.kinds.registered), ...tri(s.kinds.stages.entry), ...tri(s.kinds.stages.dinner)]) expect(v).toBeGreaterThanOrEqual(0)
      // A filter must be a plain subset: the filtered totals equal the totals over just those parties.
      const f = { years: [2010, 2015], schools: [] }
      const sub = computeStats(rowsOf(parties.filter((p) => matches(p, f)), events))
      expect(sub.expected).toBe(sum(s.years.filter((y) => f.years.includes(y.year)).map((y) => y.exp)))
      expect(sub.arrived).toBe(sum(s.years.filter((y) => f.years.includes(y.year)).map((y) => y.arr)))
    })
  }
})

describe('filterOptions', () => {
  it('counts guests per year and per school, with a key for none', () => {
    const ps = [party({ batchYear: 2012, school: 'School of Law', children: 1 }), party({ batchYear: 2010, school: 'School of Law' }), party({ batchYear: 2010, school: null })]
    const o = filterOptions(ps, (id) => ps.find((p) => p.id === id)!.partySize)
    expect(o.years).toEqual([{ year: 2010, guests: 2 }, { year: 2012, guests: 2 }])
    expect(o.schools).toEqual([{ key: 'School of Law', guests: 3 }, { key: '', guests: 1 }])
  })
  it('is empty for an empty roster', () => {
    expect(filterOptions([], () => 0)).toEqual({ years: [], schools: [] })
  })
})

describe('arrivalSeries', () => {
  const T = T0 // on a 15 minute boundary
  const entries = (spec: [number, number][]) => {
    const ps = spec.map(() => party({ children: 5 }))
    const evs = spec.map(([min, qty], i) => ev(ps[i]!.id, 'entry', qty, T + min * MIN))
    return rowsOf(ps, evs)
  }

  it('is null before the first check-in', () => {
    expect(arrivalSeries(rowsOf([party()], []), T, 100, 0)).toBeNull()
  })
  it('buckets people (not parties) into 15 minute slots, ending with the current slot', () => {
    const rows = entries([[1, 10], [16, 20], [31, 30], [46, 40]])
    const s = arrivalSeries(rows, T + 50 * MIN, 400, 100)!
    expect(s.bars.filter((b) => b.kind !== 'proj').map((b) => [b.start - T, b.n, b.kind])).toEqual([[0, 10, 'act'], [15 * MIN, 20, 'act'], [30 * MIN, 30, 'act'], [45 * MIN, 40, 'now']])
    expect(s.current).toBe(40)
    expect(s.peak).toBe(40)
  })
  it('keeps empty slots between check-ins as zero bars', () => {
    const rows = entries([[1, 5], [61, 5]])
    const s = arrivalSeries(rows, T + 62 * MIN, 1000, 10)!
    expect(s.bars.slice(0, 5).map((b) => b.n)).toEqual([5, 0, 0, 0, 5])
  })
  it('projects to 80% of expected at the mean of the last three complete slots', () => {
    const rows = entries([[1, 10], [16, 20], [31, 30], [46, 40]])
    // target 160, arrived 100, pace (10+20+30)/3 = 20, so 3 more slots
    const s = arrivalSeries(rows, T + 50 * MIN, 200, 100)!
    const proj = s.bars.filter((b) => b.kind === 'proj')
    expect(proj).toHaveLength(3)
    expect(proj.every((b) => b.n === 20)).toBe(true)
    expect(proj[0]!.start).toBe(T + 60 * MIN)
    expect(s.eta).toBe(T + 45 * MIN + 3 * 15 * MIN)
    expect(s.done).toBe(false)
    expect(s.slow).toBe(false)
  })
  it('says done, with no projection, once 80% are in', () => {
    const rows = entries([[1, 10]])
    const s = arrivalSeries(rows, T + 2 * MIN, 100, 80)!
    expect(s.done).toBe(true)
    expect(s.eta).toBeNull()
    expect(s.bars.some((b) => b.kind === 'proj')).toBe(false)
  })
  it('rounds the 80% target up', () => {
    const rows = entries([[1, 10]])
    expect(arrivalSeries(rows, T + 2 * MIN, 7, 5)!.done).toBe(false) // 5.6 -> 6
    expect(arrivalSeries(rows, T + 2 * MIN, 7, 6)!.done).toBe(true)
  })
  it('names no time when the pace is too slow (more than 8 slots away)', () => {
    const rows = entries([[1, 1], [16, 1], [31, 1], [46, 1]])
    const s = arrivalSeries(rows, T + 50 * MIN, 1000, 4)!
    expect(s.slow).toBe(true)
    expect(s.eta).toBeNull()
    expect(s.bars.some((b) => b.kind === 'proj')).toBe(false)
  })
  it('is slow, not infinite, when the recent pace is zero', () => {
    const rows = entries([[1, 10], [120, 0]])
    const s = arrivalSeries(rows, T + 150 * MIN, 100, 10)!
    expect(s.slow).toBe(true)
  })
  it('allows exactly 8 projected slots', () => {
    const rows = entries([[1, 10], [16, 10], [31, 10], [46, 10]])
    // pace 10, target 160, arrived 80, need 80 -> 8 slots
    const s = arrivalSeries(rows, T + 50 * MIN, 200, 80)!
    expect(s.bars.filter((b) => b.kind === 'proj')).toHaveLength(8)
    expect(s.slow).toBe(false)
    // need 81 -> 9 slots -> slow
    expect(arrivalSeries(rows, T + 50 * MIN, 200, 79)!.slow).toBe(true)
  })
  it('uses the only slot when the first check-in is still in the current slot', () => {
    const rows = entries([[2, 12]])
    const s = arrivalSeries(rows, T + 5 * MIN, 100, 12)!
    expect(s.bars.find((b) => b.kind === 'proj')!.n).toBe(12)
  })
  it('shows at most the last 16 slots', () => {
    const rows = entries([[0, 1], [600, 1]])
    const s = arrivalSeries(rows, T + 601 * MIN, 1000, 2)!
    expect(s.bars.filter((b) => b.kind !== 'proj')).toHaveLength(16)
    expect(s.bars.filter((b) => b.kind !== 'proj').at(-1)!.kind).toBe('now')
  })
  it('keeps the slots in order, 15 minutes apart', () => {
    const rows = entries([[1, 4], [200, 4]])
    const s = arrivalSeries(rows, T + 201 * MIN, 100, 8)!
    for (let i = 1; i < s.bars.length; i++) expect(s.bars[i]!.start - s.bars[i - 1]!.start).toBe(15 * MIN)
  })
  it('does not lose a check-in stamped after "now" (a phone clock running fast)', () => {
    const rows = entries([[40, 7]])
    const s = arrivalSeries(rows, T + 10 * MIN, 100, 7)!
    expect(s.bars.filter((b) => b.kind !== 'proj').at(-1)!.n).toBe(7)
  })
  it('ignores a voided entry', () => {
    const p = party({ children: 2 })
    const e = ev(p.id, 'entry', 3, T + MIN)
    const rows = rowsOf([p], [e, voidOf(e, T + 2 * MIN)])
    expect(arrivalSeries(rows, T + 3 * MIN, 10, 0)).toBeNull()
  })
  it('reports the peak over real slots only, never the projection', () => {
    const rows = entries([[1, 3], [16, 3], [31, 3]])
    const s = arrivalSeries(rows, T + 35 * MIN, 100, 9)!
    expect(s.peak).toBe(3)
  })
})

describe('gateRows', () => {
  const gates = COUNTERS.filter((c) => c.kind === 'gate')
  it('adds up people per gate and lists quiet gates as zero', () => {
    const a = party({ children: 2 })
    const b = party()
    const evs = [ev(a.id, 'entry', 3, T0, { counter: 'GATE-1' }), ev(b.id, 'entry', 1, T0 + MIN, { counter: 'GATE-1' })]
    expect(gateRows(gates, rowsOf([a, b], evs)).map((g) => [g.code, g.n])).toEqual([['GATE-1', 4], ['GATE-2', 0]])
  })
  it('counts each part of a party at the gate that scanned it, so the gates add up to arrived', () => {
    const a = party({ children: 2 })
    const evs = [ev(a.id, 'entry', 2, T0, { counter: 'GATE-1', alumnus: 1, spouse: 0, kids: 1 }), ev(a.id, 'entry', 1, T0 + 5 * MIN, { counter: 'GATE-2', alumnus: 0, spouse: 0, kids: 1 })]
    const rows = rowsOf([a], evs)
    const g = gateRows(gates, rows)
    expect(g.map((x) => x.n)).toEqual([2, 1])
    expect(g.reduce((n, x) => n + x.n, 0)).toBe(computeStats(rows).arrived)
  })
  it('drops a gate scan that was undone', () => {
    const a = party()
    const e = ev(a.id, 'entry', 1, T0, { counter: 'GATE-1' })
    expect(gateRows(gates, rowsOf([a], [e, voidOf(e, T0 + MIN)])).every((g) => g.n === 0)).toBe(true)
  })
  it('follows the rows, so a filter narrows it', () => {
    const a = party({ batchYear: 2010 })
    const b = party({ batchYear: 2011 })
    const evs = [ev(a.id, 'entry', 1, T0), ev(b.id, 'entry', 1, T0)]
    expect(gateRows(gates, rowsOf([a], evs))[0]!.n).toBe(1)
  })
})
