import { Fragment, useMemo, useState } from 'react'
import { Seg } from '../components/ui.tsx'
import { schoolShort } from '../lib/config.ts'
import { headsOf, type Kinds } from '../lib/state.ts'
import { computeStats, decadeOf, OTHER, pct, schoolCode, yearSplit, type Row, type SplitBy } from '../lib/stats.ts'
import { Card } from './StatsCharts.tsx'

/** The simple view: who has arrived at Event check-in. No other stage is shown, and filters do not apply. */
export function SimpleStats({ rows, by, onBy }: { rows: Row[]; by: SplitBy; onBy: (by: SplitBy) => void }) {
  return (
    <>
      <Arrived rows={rows} />
      <YearHeat rows={rows} />
      <ByYear rows={rows} by={by} onBy={onBy} />
    </>
  )
}

const width = (n: number, of: number) => (of > 0 ? Math.min(100, (n / of) * 100) : n > 0 ? 100 : 0) + '%'

function Line({ label, arr, exp, cls, sub }: { label: string; arr: number; exp: number; cls: string; sub?: boolean }) {
  // People can be counted at the door above the list, so nobody registered does not mean nobody came.
  const none = exp === 0 && arr === 0
  return (
    <div className={'sm-line' + (sub ? ' sub' : '') + (none ? ' none' : '')}>
      <span className="sm-lbl">{label}</span>
      <span className="sm-val">{none ? 'none registered' : arr + ' / ' + exp}</span>
      {!none && <span className="sm-bar" aria-hidden="true"><i className={cls} style={{ width: width(arr, exp) }} /></span>}
    </div>
  )
}

function Arrived({ rows }: { rows: Row[] }) {
  const { kinds } = useMemo(() => computeStats(rows), [rows])
  const reg = kinds.registered
  const here = kinds.stages.entry
  const family = (k: Kinds) => k.spouse + k.kids + k.parents
  const total = headsOf(reg)
  const arrived = headsOf(here)
  return (
    <Card title="Who has arrived" sub={'of ' + total + ' registered'}>
      <div>
        <p className="sm-big"><b>{arrived}</b> arrived · {pct(arrived, total)}%</p>
        <span className="sm-bar" aria-hidden="true"><i className="q5" style={{ width: width(arrived, total) }} /></span>
      </div>
      <Line label="Alumni" arr={here.alumnus} exp={reg.alumnus} cls="q5" />
      <Line label="Family" arr={family(here)} exp={family(reg)} cls="q4" />
      <div className="sm-family">
        <Line sub label="Spouses" arr={here.spouse} exp={reg.spouse} cls="q3" />
        <Line sub label="Kids" arr={here.kids} exp={reg.kids} cls="q2" />
        <Line sub label="Parents" arr={here.parents} exp={reg.parents} cls="q1" />
      </div>
    </Card>
  )
}

/** The colour ramp from nobody to the busiest year. The classes are also the plain colours where a browser cannot mix. */
const HEAT = ['hm0', 'q1', 'q2', 'q3', 'q4', 'q5']
const stop = (i: number) => (i === 0 ? 'var(--heat0)' : 'var(--q' + i + ')')

/** Where `arr` sits on the ramp. `max` is 0 until the first alumnus is in. */
function shade(arr: number, max: number) {
  const at = max > 0 ? (arr / max) * (HEAT.length - 1) : 0
  const low = Math.min(HEAT.length - 2, Math.floor(at))
  // The text turns from dark to light between the second and third steps, and neither reads well on a blend of those two.
  const part = low === 2 ? Math.round(at - low) : at - low
  return { cls: HEAT[Math.round(at)]!, background: 'color-mix(in srgb, ' + stop(low + 1) + ' ' + Math.round(part * 100) + '%, ' + stop(low) + ')' }
}

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]

/** Alumni arrived for each batch year: a row for each decade, a column for the last digit of the year. */
function YearHeat({ rows }: { rows: Row[] }) {
  const [picked, setPicked] = useState<number | null>(null)
  // The per-year totals are the same however they are split.
  const byYear = useMemo(() => new Map(yearSplit(rows, 'school').years.map((y) => [y.year, y])), [rows])
  if (byYear.size === 0) return null
  const first = Math.min(...byYear.keys())
  const last = Math.max(...byYear.keys())
  const max = Math.max(...[...byYear.values()].map((y) => y.arr))
  const decades = Array.from({ length: (decadeOf(last) - decadeOf(first)) / 10 + 1 }, (_, i) => decadeOf(first) + i * 10)
  const ticks = max >= 8 ? [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(max * t)) : [0, max]
  const detail = picked === null ? undefined : byYear.get(picked)
  return (
    <Card title="Arrived, by batch year" sub="alumni">
      <span className="t-sub muted" style={{ marginTop: -6 }}>Row is the decade, column is the last digit of the year.<span data-noshare> Tap a square for its numbers.</span></span>
      <div className="hm">
        {decades.map((decade) => (
          <Fragment key={decade}>
            <span className="hm-lbl" aria-hidden="true">{decade}s</span>
            {DIGITS.map((d) => {
              const year = decade + d
              if (year < first || year > last) return <span key={year} />
              const y = byYear.get(year)
              if (!y || (!y.exp && !y.arr)) return <span key={year} className="hm-c none" role="img" aria-label={'Batch ' + year + ': no alumni registered'} />
              const { cls, background } = shade(y.arr, max)
              return (
                <button key={year} type="button" className={'hm-c ' + cls} style={{ background }} aria-pressed={picked === year} aria-label={'Batch ' + year + ': ' + y.arr + ' of ' + y.exp + ' alumni arrived'} onClick={() => setPicked(picked === year ? null : year)}>
                  {y.arr}
                </button>
              )
            })}
          </Fragment>
        ))}
        <span />
        {DIGITS.map((d) => <span key={d} className="hm-lbl hm-digit" aria-hidden="true">{d}</span>)}
      </div>
      {max > 0 ? (
        <div className="hm-key" aria-hidden="true">
          <i />
          <div>{ticks.map((t, i) => <span key={i}>{t}</span>)}</div>
        </div>
      ) : (
        <span className="t-sub muted">No alumni have arrived yet.</span>
      )}
      {detail && <div className="hm-detail" aria-live="polite" data-noshare><b>{detail.year}</b>: {detail.arr} of {detail.exp} alumni arrived</div>}
    </Card>
  )
}

/** Darkest for the biggest group. */
const SHADE = ['q5', 'q4', 'q3', 'q2', 'q1', 'q0']

function ByYear({ rows, by, onBy }: { rows: Row[]; by: SplitBy; onBy: (by: SplitBy) => void }) {
  const [open, setOpen] = useState<number | null>(null)
  const { groups, years } = useMemo(() => yearSplit(rows, by), [rows, by])
  const name = (g: string) => (g === OTHER ? 'Others' : by === 'school' ? schoolCode(schoolShort(g)) : g)
  return (
    <Card title={'Year × ' + by}>
      <span className="t-sub muted" style={{ marginTop: -6 }}>Alumni only, family not counted. Each bar is one batch year; the coloured part has arrived.<span data-noshare> Tap a year to open it.</span></span>
      <Seg<SplitBy> label="Split by" value={by} onChange={onBy} options={[{ value: 'school', label: 'School' }, { value: 'department', label: 'Department' }]} />
      <div className="lgd">
        {groups.map((g, i) => <span key={g}><i className={SHADE[i]} />{name(g)}</span>)}
      </div>
      <div>
        {years.map((y) => (
          <div key={y.year}>
            <button type="button" className="sm-year" aria-expanded={open === y.year} onClick={() => setOpen(open === y.year ? null : y.year)}>
              <span className="sm-lbl">{y.year}</span>
              <span className="sm-val">{y.arr} of {y.exp} arrived</span>
              <span className="sm-bar split" aria-hidden="true">
                {y.parts.map((p, i) => (p.arr ? <i key={groups[i]} className={SHADE[i]} style={{ width: width(p.arr, y.exp) }} /> : null))}
              </span>
            </button>
            {open === y.year && (
              <ul className="sm-parts">
                {y.parts.map((p, i) => (p.exp || p.arr ? <li key={groups[i]}><i className={SHADE[i]} /><span>{name(groups[i]!)}</span><b>{p.arr} of {p.exp}</b></li> : null))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </Card>
  )
}
