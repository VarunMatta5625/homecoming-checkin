// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Roster, SyncStatus } from '../lib/hooks.ts'
import { ev, MIN, party, resetIds, rosterOf, T0, voidOf } from '../test/fixtures.ts'
import type { Party, ScanEvent } from '../lib/types.ts'

const h = vi.hoisted(() => ({
  roster: undefined as Roster | undefined,
  status: { online: true, syncing: false, pending: 0, failed: 0 } as SyncStatus,
  now: 0,
  lastSyncAt: null as number | null,
  role: 'admin' as 'admin' | 'staff',
  kickSync: vi.fn(),
  retryFailed: vi.fn(),
  statsImages: vi.fn(async () => [] as File[]),
  shareOrSave: vi.fn(async () => 'shared' as const),
}))
vi.mock('../lib/statsShot.ts', () => ({ statsImages: h.statsImages, shareOrSave: h.shareOrSave }))

vi.mock('../lib/hooks.ts', () => ({ useRoster: () => h.roster, useSyncStatus: () => h.status, useNow: () => h.now }))
vi.mock('../lib/prefs.ts', () => ({ prefs: { use: () => ({ lastSyncAt: h.lastSyncAt, session: { actorId: 'a', email: 'a@b.co', name: 'A', role: h.role } }) } }))
vi.mock('../lib/sync.ts', () => ({ kickSync: h.kickSync, retryFailed: h.retryFailed, syncWhileOpen: () => () => {} }))
// The real Screen pulls in the backend, sync and session. Only its title and children matter here.
vi.mock('../components/layout.tsx', () => ({ Screen: ({ title, children }: { title?: string; children: React.ReactNode }) => <main><h1>{title}</h1>{children}</main> }))

import { BUILTIN_COUNTERS } from '../lib/config.ts'
import { countersStore } from '../lib/counters.ts'
import { StatsScreen } from './Stats.tsx'

const NOW = T0 + 90 * MIN

/** Ten guests: 7 in, one party that may be listed twice (needs review), one walk-in party. */
function scenario() {
  const A = party({ batchYear: 2010, school: 'School of Technology', spouse: 'yes', children: 2, parking: 'four_wheeler' }) // 4
  const B = party({ batchYear: 2010, school: 'School of Science' }) // 1
  const C = party({ batchYear: 2005, school: 'School of Technology', spouse: 'yes' }) // 2, not here
  const D = party({ batchYear: 2015, school: null, source: 'onspot', children: 1, parking: 'two_wheeler' }) // 2
  const E = party({ batchYear: 2010, school: 'School of Technology', possibleDuplicateOf: A.id }) // 1, shares a mobile with A
  const events: ScanEvent[] = [
    ev(A.id, 'entry', 3, T0 + 10 * MIN, { counter: 'GATE-1' }),
    ev(B.id, 'entry', 1, T0 + 20 * MIN, { counter: 'GATE-2' }),
    ev(D.id, 'entry', 2, T0 + 30 * MIN, { counter: 'GATE-1' }),
    ev(E.id, 'entry', 1, T0 + 35 * MIN, { counter: 'GATE-2' }),
  ]
  return { parties: [A, B, C, D, E], events }
}

function load(parties: Party[], events: ScanEvent[]) {
  h.roster = rosterOf(parties, events)
}

/** Most tests are about the detailed view; the screen opens on the simple one. */
function mount(detailed = true) {
  const r = render(
    <MemoryRouter initialEntries={['/stats']}>
      <Routes>
        <Route path="/stats" element={<StatsScreen />} />
        <Route path="/stats/review" element={<div>REVIEW PAGE</div>} />
      </Routes>
    </MemoryRouter>,
  )
  // The choice is kept while the app is open, so it carries over from the last test.
  const sw = screen.queryByRole('switch', { name: 'Detailed view' })
  if (sw && (sw.getAttribute('aria-checked') === 'true') !== detailed) fireEvent.click(sw)
  return r
}

const tiles = () => [...document.querySelectorAll('.st-tile')].map((t) => t.textContent)
const tab = (name: string) => within(screen.getByRole('group', { name: 'Stats view' })).getByRole('button', { name })
const click = (el: Element) => fireEvent.click(el)

beforeEach(() => {
  resetIds()
  h.roster = undefined
  h.status = { online: true, syncing: false, pending: 0, failed: 0 }
  h.now = NOW
  h.lastSyncAt = NOW - 2 * MIN
  h.role = 'admin'
  h.kickSync.mockReset()
  h.retryFailed.mockReset()
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
  window.scrollTo = vi.fn()
})

afterEach(() => {
  countersStore.set({ list: BUILTIN_COUNTERS })
  // The tab and filter live in a module-level store so they survive navigation. Put them back for the next test.
  const clear = screen.queryByRole('button', { name: 'Clear' }) as HTMLButtonElement | null
  if (clear && !clear.disabled) click(clear)
  const entry = screen.queryByRole('group', { name: 'Stats view' })
  if (entry) click(within(entry).getByRole('button', { name: 'Overview' }))
  cleanup()
  vi.useRealTimers()
})

describe('states before there are numbers', () => {
  it('renders only the title while the roster loads', () => {
    mount()
    expect(screen.getByRole('heading', { name: 'Stats' })).toBeTruthy()
    expect(tiles()).toEqual([])
  })
  it('says the first sync has not finished when no guests and never synced', () => {
    h.lastSyncAt = null
    load([], [])
    mount()
    expect(screen.getByText('Getting the numbers')).toBeTruthy()
  })
  it('offers Sync now when synced but the guest list is empty', () => {
    load([], [])
    mount()
    expect(screen.getByText('No guests loaded yet')).toBeTruthy()
    click(screen.getByRole('button', { name: /Sync now/ }))
    expect(h.kickSync).toHaveBeenCalledTimes(1)
  })
  it('shows zeros and friendly empty-chart text before anyone has arrived', () => {
    const ps = [party({ children: 1 }), party()]
    load(ps, [])
    mount()
    expect(tiles()).toEqual(['0Arrived', '0%of 3 expected', '0Review'])
    expect(screen.getByText('No one has arrived yet.')).toBeTruthy()
  })
})

describe('header tiles and footer', () => {
  it('shows people on campus, percent and the review count', () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
    expect(tiles()).toEqual(['7Arrived', '70%of 10 expected', '1 Review ›'])
  })
  it('the Review tile goes to the review screen', () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
    click(document.querySelector('button.st-tile.warn')!)
    expect(screen.getByText('REVIEW PAGE')).toBeTruthy()
  })
  it('shows a staff member the review count but does not open the review screen or raise an alert for it', () => {
    const { parties, events } = scenario()
    load(parties, events)
    h.role = 'staff'
    mount()
    expect(document.querySelector('button.st-tile.warn')).toBeNull()
    expect(tiles()[2]).toMatch(/^[1-9]/)
    expect(document.querySelector('.st-alert')).toBeNull()
  })
  it('shows when the numbers were updated and how many changes are still syncing', () => {
    const { parties, events } = scenario()
    load(parties, events)
    h.status = { ...h.status, pending: 3 }
    mount()
    const foot = document.querySelector('.st-foot')!.textContent!
    expect(foot).toMatch(/^Updated /)
    expect(foot).toContain('3 changes on this phone still syncing.')
    expect(foot).toContain('every phone this one has heard from')
  })
  it('says "Not synced yet" before any sync', () => {
    const { parties, events } = scenario()
    load(parties, events)
    h.lastSyncAt = null
    mount()
    expect(document.querySelector('.st-foot')!.textContent).toMatch(/^Not synced yet\./)
  })
  it('warns when offline and says how stale the numbers are', () => {
    const { parties, events } = scenario()
    load(parties, events)
    h.status = { ...h.status, online: false }
    h.lastSyncAt = NOW - 12 * MIN
    mount()
    const banner = document.querySelector('.banner')!.textContent!
    expect(banner).toMatch(/^Offline/)
    expect(banner).toMatch(/Last synced .*12 min ago/)
    expect(document.querySelector('.st-foot b')!.textContent).toMatch(/Last synced .*12 min ago/)
  })
  it('has no offline banner when online', () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
    expect(document.querySelector('.banner')).toBeNull()
  })
})

describe('alerts', () => {
  it('starts collapsed with a "+N more" and expands and collapses', () => {
    const { parties, events } = scenario()
    load(parties, events)
    h.status = { ...h.status, failed: 2 }
    mount()
    // failed syncs and one review: two alerts
    expect(screen.getByText('+1 more')).toBeTruthy()
    expect(screen.queryByText(/needs? review/)).toBeNull()
    click(screen.getByText('+1 more'))
    expect(screen.getByText('2 syncs failed on this phone. Tap to retry')).toBeTruthy()
    expect(screen.getByText('1 party needs review')).toBeTruthy()
    click(screen.getByText('Show fewer'))
    expect(screen.getByText('+1 more')).toBeTruthy()
  })
  it('retries failed syncs when the alert is tapped', () => {
    const p = party()
    load([p], [])
    h.status = { ...h.status, failed: 1 }
    mount()
    click(screen.getByText('1 sync failed on this phone. Tap to retry'))
    expect(h.retryFailed).toHaveBeenCalledTimes(1)
  })
  it('opens the review screen from the alert', () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
    click(screen.getByText('1 party needs review'))
    expect(screen.getByText('REVIEW PAGE')).toBeTruthy()
  })
  it('shows no alert strip when all is well', () => {
    const p = party()
    load([p], [])
    mount()
    expect(document.querySelector('.st-alerts')).toBeNull()
  })
})

describe('Entry tab', () => {
  it('shows how far arrivals are from the goal', () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
    expect(screen.getByRole('heading', { name: 'Arrival goal' })).toBeTruthy()
    expect(document.body.textContent).toMatch(/1 more to reach 80% \(8 people\)\./)
  })
  it('shows who has arrived by kind, from real counts', () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
    expect(screen.getByRole('img', { name: 'Registered: 5 alumni, 2 spouses, 3 kids, 0 family' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Arrived: 4 alumni, 1 spouses, 2 kids, 0 family' })).toBeTruthy()
    expect(screen.queryByText(/estimated/)).toBeNull()
  })
  it('says how many more people it takes to reach the 80% goal', () => {
    const ps = Array.from({ length: 4 }, () => party({ children: 5 }))
    load(ps, [ev(ps[0]!.id, 'entry', 6, T0 + 40 * MIN), ev(ps[1]!.id, 'entry', 6, T0 + 55 * MIN), ev(ps[2]!.id, 'entry', 6, T0 + 70 * MIN)])
    mount()
    expect(document.body.textContent).toMatch(/2 more to reach 80% \(20 people\)\./)
  })
  it('does not break at 100% with everybody in', () => {
    const p = party({ children: 1 })
    load([p], [ev(p.id, 'entry', 2, T0)])
    mount()
    expect(tiles()[1]).toBe('100%of 2 expected')
    expect(document.body.textContent).toMatch(/The 80% goal \(2 people\) is reached\./)
  })
})

describe('Breakdown tab', () => {
  const open = () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
    click(tab('Guests'))
  }
  it('lists years with arrived over expected', () => {
    open()
    expect(screen.getByRole('button', { name: '2010: 5 of 6 arrived' }).textContent).toContain('5 / 6 · 83%')
    expect(screen.getByRole('button', { name: '2005: 0 of 2 arrived' }).textContent).toContain('0 of 2')
    expect(screen.getByRole('button', { name: '2015: 2 of 2 arrived' })).toBeTruthy()
  })
  it('sorts by percent with the lowest first', () => {
    open()
    const card = screen.getByRole('heading', { name: 'By batch year' }).closest('section')!
    click(within(card).getByRole('button', { name: '%' }))
    expect([...card.querySelectorAll('.prow .lbl')].map((l) => l.textContent)).toEqual(['2005', '2010', '2015'])
    expect(card.textContent).toContain('lowest arrival first')
  })
  it('lists schools biggest first, and a guest with no school as "No school"', () => {
    open()
    const card = screen.getByRole('heading', { name: 'By school' }).closest('section')!
    expect([...card.querySelectorAll('.prow .lbl')].map((l) => l.textContent)).toEqual(['Technology', 'No school', 'Science'])
  })
  it('breaks parking out by vehicle', () => {
    open()
    const card = screen.getByRole('heading', { name: 'Parking' }).closest('section')!
    expect([...card.querySelectorAll('.pk-n')].map((n) => n.textContent)).toEqual(['1', '1', '1', '1'])
  })
  it('puts everyone on campus in the right decade', () => {
    open()
    expect(screen.getByRole('img', { name: 'Arrived by decade: 2010s 7' })).toBeTruthy()
  })
  it('limits to six years until asked', () => {
    const ps = [2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008].map((y) => party({ batchYear: y }))
    load(ps, [])
    mount()
    click(tab('Guests'))
    const card = screen.getByRole('heading', { name: 'By batch year' }).closest('section')!
    expect(card.querySelectorAll('.prow')).toHaveLength(6)
    click(within(card).getByRole('button', { name: 'Show 2 more years' }))
    expect(card.querySelectorAll('.prow')).toHaveLength(8)
    click(within(card).getByRole('button', { name: 'Show fewer years' }))
    expect(card.querySelectorAll('.prow')).toHaveLength(6)
  })
  it('does not break when nobody has arrived', () => {
    load([party({ children: 1 }), party({ batchYear: 2011 })], [])
    mount()
    click(tab('Guests'))
    expect(screen.getByRole('img', { name: /^Arrived by decade:/ })).toBeTruthy()
  })
})

describe('filtering', () => {
  const open = () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
  }
  it('starts with Clear disabled and no "Filtered" note', () => {
    open()
    expect((screen.getByRole('button', { name: 'Clear' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByText(/Filtered:/)).toBeNull()
  })
  it('picks a year in the sheet, previews the guest count, and applies it', () => {
    open()
    click(screen.getByRole('button', { name: /^Year/ }))
    const dlg = screen.getByRole('dialog', { name: 'Filter' })
    click(within(dlg).getByRole('checkbox', { name: /2010/ }))
    click(within(dlg).getByRole('button', { name: 'Show 6 guests' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText(/Filtered:/).textContent).toBe('Filtered: 2010')
    expect(screen.getByText('Partial numbers')).toBeTruthy()
    expect(tiles()).toEqual(['5Arrived', '83%of 6 expected', '1 Review ›'])
    expect(screen.getByRole('button', { name: /^Year · 1/ })).toBeTruthy()
  })
  it('does not apply anything when the sheet is closed without applying', () => {
    open()
    click(screen.getByRole('button', { name: /^School/ }))
    const dlg = screen.getByRole('dialog', { name: 'Filter' })
    click(within(dlg).getByRole('checkbox', { name: /Science/ }))
    click(within(dlg).getByRole('button', { name: 'Close' }))
    expect(screen.queryByText(/Filtered:/)).toBeNull()
    expect(tiles()[0]).toBe('7Arrived')
  })
  it('keeps the filter and the tab when you leave and come back', () => {
    open()
    click(tab('Guests'))
    click(screen.getByRole('button', { name: '2005: 0 of 2 arrived' }))
    cleanup()
    mount()
    expect(screen.getByText(/Filtered:/).textContent).toBe('Filtered: 2005')
    expect(within(screen.getByRole('group', { name: 'Stats view' })).getByRole('button', { name: 'Guests' }).getAttribute('aria-pressed')).toBe('true')
  })
  it('filters from a year row, tells you with a toast, and Undo puts it back', () => {
    open()
    click(tab('Guests'))
    click(screen.getByRole('button', { name: '2015: 2 of 2 arrived' }))
    const toast = screen.getByRole('status')
    expect(toast.textContent).toContain('Filtered to 2015')
    expect(toast.textContent).toContain('2 of 2 arrived')
    click(within(toast).getByRole('button', { name: /Undo/ }))
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByText(/Filtered:/)).toBeNull()
  })
  it('filters to a school, with "No school" for a guest without one', () => {
    open()
    click(tab('Guests'))
    const card = screen.getByRole('heading', { name: 'By school' }).closest('section')!
    click(within(card).getByRole('button', { name: /^No school/ }))
    expect(screen.getByText(/Filtered:/).textContent).toBe('Filtered: No school')
    expect(tiles()[1]).toBe('100%of 2 expected')
  })
  it('combines year and school when a grid cell is tapped', () => {
    open()
    click(tab('Guests'))
    click(screen.getByRole('button', { name: /^2010 Technology: 4 of 5 arrived$/ }))
    expect(screen.getByText(/Filtered:/).textContent).toBe('Filtered: 2010 · Technology')
    expect(screen.getByRole('status').textContent).toContain('4 of 5 arrived')
  })
  it('rings the matching grid cells while still showing everyone', () => {
    open()
    click(tab('Guests'))
    click(screen.getByRole('button', { name: '2005: 0 of 2 arrived' }))
    const rung = [...document.querySelectorAll('.gc.sel')]
    expect(rung.length).toBeGreaterThan(0)
    expect(rung.every((c) => /^2005 /.test(c.getAttribute('aria-label')!))).toBe(true)
    expect(document.querySelectorAll('.ggrid tbody tr')).toHaveLength(3)
  })
  it('says nobody matches and offers to clear when a combination is empty', () => {
    open()
    click(tab('Guests'))
    click(screen.getByRole('button', { name: /^2005 Science: no registrations$/ }))
    expect(screen.getByText('No guests match')).toBeTruthy()
    expect(screen.getByText(/Nobody from 2005 registered with Science/)).toBeTruthy()
    click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.queryByText('No guests match')).toBeNull()
    expect(tiles()[0]).toBe('7Arrived')
  })
  it('Clear says how many guests are showing again, and Undo restores the filter', () => {
    open()
    click(tab('Guests'))
    click(screen.getByRole('button', { name: '2015: 2 of 2 arrived' }))
    click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByRole('status').textContent).toContain('Filters cleared')
    expect(screen.getByRole('status').textContent).toContain('Showing all 10 guests')
    click(within(screen.getByRole('status')).getByRole('button', { name: /Undo/ }))
    expect(screen.getByText(/Filtered:/).textContent).toBe('Filtered: 2015')
  })
  it('hides the toast after six seconds', () => {
    open()
    click(tab('Guests'))
    vi.useFakeTimers()
    click(screen.getByRole('button', { name: '2015: 2 of 2 arrived' }))
    expect(screen.getByRole('status')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(6001)
    })
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('narrows the Entry numbers to the filter too', () => {
    open()
    click(tab('Guests'))
    click(screen.getByRole('button', { name: '2015: 2 of 2 arrived' }))
    click(tab('Overview'))
    expect(document.querySelector('.st-tiles')!.textContent).toContain('2Arrived')
    expect(document.body.textContent).toMatch(/goal \(2 people\) is reached/)
  })
})

describe('compact header', () => {
  const scrollTo = (y: number) => {
    Object.defineProperty(window, 'scrollY', { value: y, configurable: true })
    act(() => {
      window.dispatchEvent(new Event('scroll'))
    })
  }
  it('shrinks to one line after scrolling and grows back near the top, not before', () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
    scrollTo(100)
    expect(document.querySelector('.st-tiles')).not.toBeNull() // under 150: still full
    scrollTo(200)
    const mini = screen.getByRole('button', { name: 'Show all numbers' })
    expect(mini.textContent).toContain('7 arrived')
    expect(mini.textContent).toContain('70% of 10')
    scrollTo(60)
    expect(screen.queryByRole('button', { name: 'Show all numbers' })).not.toBeNull() // hysteresis: still compact above 24
    scrollTo(10)
    expect(document.querySelector('.st-tiles')).not.toBeNull()
  })
  it('scrolls to the top when the one-line header is tapped', () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
    scrollTo(300)
    click(screen.getByRole('button', { name: 'Show all numbers' }))
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0 })
  })
  it('hides the "Filtered" note while compact but keeps the filter chips', () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
    click(tab('Guests'))
    click(screen.getByRole('button', { name: '2015: 2 of 2 arrived' }))
    scrollTo(300)
    expect(screen.queryByText(/Filtered:/)).toBeNull()
    expect(screen.getByRole('button', { name: /^Year · 1/ })).toBeTruthy()
  })
})

describe('simple view', () => {
  const lines = () => [...document.querySelectorAll('.sm-line')].map((l) => l.querySelector('.sm-lbl')!.textContent + ' ' + l.querySelector('.sm-val')!.textContent)
  const big = () => document.querySelector('.sm-big')!.textContent
  const years = () => [...document.querySelectorAll('.sm-year')].map((y) => y.querySelector('.sm-lbl')!.textContent + ' ' + y.querySelector('.sm-val')!.textContent)

  it('counts Event check-in only, by kind, and no other stage', () => {
    const A = party({ spouse: 'maybe', children: 2 })
    const B = party({ spouse: 'yes' })
    // B is through Verification and Security but not Event check-in. A also went to dinner.
    load([A, B], [
      ev(A.id, 'entry', 2, T0, { alumnus: 1, spouse: 1, kids: 0, parents: 0 }),
      ev(A.id, 'dinner', 2, T0 + MIN, { alumnus: 1, spouse: 1, kids: 0, parents: 0 }),
      ev(B.id, 'verification', 2, T0, { alumnus: 1, spouse: 1, kids: 0, parents: 0 }),
      ev(B.id, 'security', 2, T0 + MIN, { alumnus: 1, spouse: 1, kids: 0, parents: 0 }),
    ])
    mount(false)
    expect(screen.getByText('of 6 registered')).toBeTruthy()
    expect(big()).toBe('2 arrived · 33%')
    expect(lines()).toEqual(['Alumni 1 / 2', 'Spouses 1 / 2', 'Kids 0 / 2', 'Family none registered'])
    expect(document.querySelector('.st-tile')).toBeNull()
    expect(screen.queryByRole('group', { name: 'Stats view' })).toBeNull()
  })

  it('counts alumni only in the year bars, never family', () => {
    const A = party({ spouse: 'yes', children: 2 })
    const B = party({ spouse: 'yes' })
    // B's spouse came without B.
    load([A, B], [
      ev(A.id, 'entry', 4, T0, { alumnus: 1, spouse: 1, kids: 2, parents: 0 }),
      ev(B.id, 'entry', 1, T0, { alumnus: 0, spouse: 1, kids: 0, parents: 0 }),
    ])
    mount(false)
    expect(big()).toBe('5 arrived · 83%')
    expect(years()).toEqual(['2010 1 of 2 arrived'])
  })

  it('shows family (parents and siblings) counted at the door even when none were registered', () => {
    const A = party()
    load([A], [ev(A.id, 'entry', 3, T0, { alumnus: 1, spouse: 0, kids: 0, parents: 2 })])
    mount(false)
    expect(lines()).toContain('Family 2 / 0')
  })

  it('adds siblings to the family line', () => {
    const A = party({ parents: 1 })
    load([A], [ev(A.id, 'entry', 5, T0, { alumnus: 1, spouse: 0, kids: 0, parents: 1, siblings: 3 })])
    mount(false)
    expect(lines()).toContain('Family 4 / 1')
  })

  it('lists batch years newest first, opens one by school, and ignores the detailed filter', () => {
    const { parties, events } = scenario()
    load(parties, events)
    mount()
    click(tab('Guests'))
    click(screen.getByRole('button', { name: /^2005:/ }))
    click(screen.getByRole('switch', { name: 'Detailed view' }))
    expect(years()).toEqual(['2015 1 of 1 arrived', '2010 3 of 3 arrived', '2005 0 of 1 arrived'])
    click(screen.getByRole('button', { name: /^2010/ }))
    expect([...document.querySelectorAll('.sm-parts li')].map((l) => l.textContent)).toEqual(['Tech2 of 2', 'Sci1 of 1'])
  })

  it('splits Department by degree, whatever way it is written, and puts the rest and blanks in Others', () => {
    const courses = ['Bachelor of Engineering / Technology', 'B.Tech, Mechanical', 'btech', 'MBA', 'Master of Business Administration', 'C', 'D', 'E', 'F', null]
    load(courses.map((course) => party({ course })), [])
    mount(false)
    click(screen.getByRole('button', { name: 'Department' }))
    expect([...document.querySelectorAll('.lgd span')].map((s) => s.textContent)).toEqual(['B.Tech', 'MBA', 'C', 'D', 'E', 'Others'])
    click(screen.getByRole('button', { name: /^2010/ }))
    const parts = [...document.querySelectorAll('.sm-parts li')].map((l) => l.textContent)
    expect(parts[0]).toBe('B.Tech0 of 3')
    expect(parts.at(-1)).toBe('Others0 of 2')
    click(screen.getByRole('button', { name: 'School' }))
  })

  it('counts a course typed as "Other" with the rest, once', () => {
    load([party({ course: 'MBA' }), party({ course: 'Other' }), party()], [])
    mount(false)
    click(screen.getByRole('button', { name: 'Department' }))
    expect([...document.querySelectorAll('.lgd span')].map((s) => s.textContent)).toEqual(['MBA', 'Others'])
    click(screen.getByRole('button', { name: 'School' }))
  })

  it('names six schools without an Other when every guest has one', () => {
    load(['Technology', 'Business', 'Science', 'Law', 'Pharmacy', 'Architecture'].map((s) => party({ school: 'School of ' + s })), [])
    mount(false)
    const legend = [...document.querySelectorAll('.lgd span')].map((s) => s.textContent)
    expect(legend).toHaveLength(6)
    expect(legend).not.toContain('Others')
  })
})

describe('batch-year heatmap', () => {
  const cell = (year: number) => screen.getByLabelText(new RegExp('^Batch ' + year + ':'))
  const names = () => [...document.querySelectorAll('.hm-c')].map((c) => c.getAttribute('aria-label'))
  const alumnus = { alumnus: 1, spouse: 0, kids: 0, parents: 0 }

  it('sits between the totals and the year bars, in the simple view only', () => {
    const s = scenario()
    load(s.parties, s.events)
    mount(false)
    expect([...document.querySelectorAll('.st-card h3')].map((h3) => h3.textContent)).toEqual(['Who has arrived', 'Arrived, by batch year', 'Year × school'])
    click(screen.getByRole('switch', { name: 'Detailed view' }))
    expect(document.querySelector('.hm')).toBeNull()
  })

  it('counts alumni at Event check-in only: no family, no other stage, nothing undone, on-spot included', () => {
    const family = party({ spouse: 'yes', children: 2 })
    const onSpot = party({ source: 'onspot' })
    const undone = party()
    const elsewhere = party()
    const wrong = ev(undone.id, 'entry', 1, T0, alumnus)
    load([family, onSpot, undone, elsewhere], [
      ev(family.id, 'entry', 4, T0, { alumnus: 1, spouse: 1, kids: 2, parents: 0 }),
      ev(onSpot.id, 'entry', 1, T0, alumnus),
      wrong,
      voidOf(wrong, T0 + MIN),
      ev(elsewhere.id, 'security', 1, T0, alumnus),
    ])
    mount(false)
    expect(cell(2010).textContent).toBe('2')
    expect(cell(2010).getAttribute('aria-label')).toBe('Batch 2010: 2 of 4 alumni arrived')
  })

  it('takes its rows from the guest list, hatching empty years inside the range and leaving the rest blank', () => {
    load([party({ batchYear: 1998 }), party({ batchYear: 2026 })], [])
    mount(false)
    expect([...document.querySelectorAll('.hm-lbl:not(.hm-digit)')].map((l) => l.textContent)).toEqual(['1990s', '2000s', '2010s', '2020s'])
    expect(names()).toHaveLength(2026 - 1998 + 1)
    expect(names()[0]).toBe('Batch 1998: 0 of 1 alumni arrived')
    expect(names().at(-1)).toBe('Batch 2026: 0 of 1 alumni arrived')
    expect(cell(2005).getAttribute('aria-label')).toBe('Batch 2005: no alumni registered')
    expect(cell(2005).tagName).toBe('SPAN')
  })

  it('shows plain zeros and no colour bar before anyone has arrived', () => {
    load([party(), party({ batchYear: 2012 })], [])
    mount(false)
    expect(cell(2010).className).toBe('hm-c hm0')
    expect(screen.getByText('No alumni have arrived yet.')).toBeTruthy()
    expect(document.querySelector('.hm-key')).toBeNull()
    expect(document.body.innerHTML).not.toContain('NaN')
  })

  it('gives the busiest year the darkest shade; a single arrival looks like none and the number tells them apart', () => {
    const busy = Array.from({ length: 40 }, () => party({ batchYear: 2010 }))
    const one = party({ batchYear: 2011 })
    const none = party({ batchYear: 2012 })
    load([...busy, one, none], [...busy, one].map((p) => ev(p.id, 'entry', 1, T0, alumnus)))
    mount(false)
    expect(cell(2010).className).toBe('hm-c q5')
    expect(cell(2012).className).toBe('hm-c hm0')
    expect(cell(2011).className).toBe('hm-c hm0')
    expect(cell(2011).textContent).toBe('1')
    expect([...document.querySelectorAll('.hm-key span')].map((s) => s.textContent)).toEqual(['0', '10', '20', '30', '40'])
  })

  it('never blends the two steps where the text colour flips, so numbers stay readable', () => {
    const counts = [100, 48, 52]
    const parties = counts.flatMap((n, i) => Array.from({ length: n }, () => party({ batchYear: 2010 + i })))
    load(parties, parties.map((p) => ev(p.id, 'entry', 1, T0, alumnus)))
    mount(false)
    // 48 and 52 of 100 fall either side of halfway between the second and third steps.
    expect(cell(2011).className).toBe('hm-c q2')
    expect(cell(2012).className).toBe('hm-c q3')
    for (const year of [2011, 2012]) expect((cell(year) as HTMLElement).style.background).not.toMatch(/(?<!\d)([1-9]\d?)%/)
  })

  it('shows only the two ends of the colour bar for small numbers', () => {
    const p = party()
    load([p], [ev(p.id, 'entry', 1, T0, alumnus)])
    mount(false)
    expect([...document.querySelectorAll('.hm-key span')].map((s) => s.textContent)).toEqual(['0', '1'])
  })

  it('shows a year’s numbers on tap and hides them on a second tap', () => {
    const s = scenario()
    load(s.parties, s.events)
    mount(false)
    expect(document.querySelector('.hm-detail')).toBeNull()
    click(cell(2010))
    expect(document.querySelector('.hm-detail')!.textContent).toBe('2010: 3 of 3 alumni arrived')
    expect(cell(2010).getAttribute('aria-pressed')).toBe('true')
    click(cell(2005))
    expect(document.querySelector('.hm-detail')!.textContent).toBe('2005: 0 of 1 alumni arrived')
    click(cell(2005))
    expect(document.querySelector('.hm-detail')).toBeNull()
  })

  it('stays in the shared picture, without the tap hint or the tapped detail', () => {
    const s = scenario()
    load(s.parties, s.events)
    mount(false)
    click(cell(2010))
    const hidden = '.seg,.btn,.st-seg-s,[data-noshare]'
    expect(cell(2010).closest(hidden)).toBeNull()
    expect(screen.getByText('Tap a square for its numbers.').closest(hidden)).toBeTruthy()
    expect(document.querySelector('.hm-detail')!.closest(hidden)).toBeTruthy()
  })
})

describe('share', () => {
  it('sits above the view switch and sends whichever view is showing', async () => {
    const s = scenario()
    load(s.parties, s.events)
    mount(false)
    const button = screen.getByRole('button', { name: 'Share' })
    expect(button.compareDocumentPosition(screen.getByRole('switch', { name: 'Detailed view' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await act(async () => click(button))
    expect(h.statsImages).toHaveBeenLastCalledWith(expect.anything(), expect.stringContaining('Homecoming 2026 · '), expect.stringMatching(/^As of [^·]+$/), expect.stringMatching(/^stats-[A-Z]+-\d{4}$/))
    click(screen.getByRole('switch', { name: 'Detailed view' }))
    await act(async () => click(screen.getByRole('button', { name: 'Share' })))
    expect(h.statsImages).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.stringMatching(/· (Overview|Guests|Dinner)/), expect.anything())
    expect(h.shareOrSave).toHaveBeenCalledTimes(2)
  })
})
